import Lean.Data.Json
import HSWMSemanticLifecycleRefinement
import HSWMSHA256
import HSWMStrictJson
import HSWMCanonicalStateStructural
import HSWMJournalDecode
import HSWMJournalValidation
import Std.Data.HashSet.Lemmas

/-!
# Ordered execution witness for a decoded semantic program

A program occurrence carries its incoming role, even when two incidences name
the same immutable program. A leaf binds its full ancestor chain and its
ordered relation roles and exception references. This checker compares a
completed trace to the decoded, ordered program for one snapshot.

The adapter is responsible for obtaining the program from the pinned graph,
verifying content hashes and extracting observations from the actual trace and
request. This module does not prove the JSON decoder, the TS interpreter, or
what a model does with an exception.
-/

namespace HSWM.ComposedSemanticExecution

open Lean
open HSWM.SemanticLifecycleRefinement (Key OrderedRole)

open HSWM.CanonicalStateStructural (Reference Provenance)
deriving instance FromJson for OrderedRole

structure Binding where
  key : Key
  owner : String
  contentSha256 : String
deriving Repr, DecidableEq, FromJson

structure LeafFrame where
  relationKey : Key
  relationOwner : String
  event : String
  roles : List OrderedRole
  exceptionRefs : List String
deriving Repr, DecidableEq, FromJson

structure Step where
  role : String
  frame : LeafFrame
deriving Repr, DecidableEq, FromJson

mutual
  inductive Program where
    | leaf (binding : Binding) (steps : List Step)
    | composed (binding : Binding) (members : Members)

  inductive Members where
    | nil
    | cons (role : String) (child : Program) (remaining : Members)
end

structure Dispatch where
  path : List String
  ancestry : List Binding
  stateRevision : Nat
  frame : LeafFrame
deriving Repr, DecidableEq, FromJson

mutual
  def plan (revision : Nat) (path : List String) (ancestry : List Binding) :
      Program → List Dispatch
    | .leaf binding steps =>
      steps.map fun step => ⟨path ++ [step.role], ancestry ++ [binding], revision, step.frame⟩
    | .composed binding members =>
      planMembers revision path (ancestry ++ [binding]) members

  def planMembers (revision : Nat) (path : List String) (ancestry : List Binding) :
      Members → List Dispatch
    | .nil => []
    | .cons role child remaining =>
      plan revision (path ++ [role]) ancestry child ++ planMembers revision path ancestry remaining
end

def expected (revision : Nat) (program : Program) : List Dispatch :=
  plan revision [] [] program

/-- Structural agreement of a completed execution with its decoded snapshot. -/
def accepted (revision : Nat) (program : Program) (observed : List Dispatch) : Bool :=
  decide (observed = expected revision program)

theorem accepted_iff (revision : Nat) (program : Program) (observed : List Dispatch) :
    accepted revision program observed = true ↔ observed = expected revision program := by
  simp [accepted]

mutual
  /-- Every planned occurrence comes from the same snapshot, at any finite depth. -/
  theorem plan_revision (revision : Nat) (path : List String) (ancestry : List Binding)
      (program : Program) (entry : Dispatch) (seen : entry ∈ plan revision path ancestry program) :
      entry.stateRevision = revision := by
    cases program with
    | leaf binding steps =>
      rw [plan, List.mem_map] at seen
      rcases seen with ⟨step, _, rfl⟩
      rfl
    | composed binding members =>
      exact members_revision revision path (ancestry ++ [binding]) members entry seen

  theorem members_revision (revision : Nat) (path : List String) (ancestry : List Binding)
      (members : Members) (entry : Dispatch)
      (seen : entry ∈ planMembers revision path ancestry members) :
      entry.stateRevision = revision := by
    cases members with
    | nil => simp [planMembers] at seen
    | cons role child remaining =>
      rw [planMembers, List.mem_append] at seen
      exact seen.elim (plan_revision revision (path ++ [role]) ancestry child entry)
        (members_revision revision path ancestry remaining entry)
end

theorem accepted_observes_one_snapshot (revision : Nat) (program : Program)
    (observed : List Dispatch) (ok : accepted revision program observed = true)
    (entry : Dispatch) (seen : entry ∈ observed) : entry.stateRevision = revision := by
  rw [(accepted_iff revision program observed).mp ok] at seen
  exact plan_revision revision [] [] program entry seen

/-- The first child occupies a contiguous prefix. A repeated child under
another role gets its own occurrence in the remaining ordered suffix. -/
theorem first_member_prefix (revision : Nat) (path : List String) (ancestry : List Binding)
    (root : Binding) (role : String) (child : Program) (remaining : Members) :
    plan revision path ancestry (.composed root (.cons role child remaining)) =
      plan revision (path ++ [role]) (ancestry ++ [root]) child ++
        planMembers revision path (ancestry ++ [root]) remaining := by
  rw [plan, planMembers]

/-- Changing exceptions at an observed position requires changing the expected
execution at that same position. Order and multiplicity are kept by List. -/
theorem accepted_keeps_exception_at (revision : Nat) (program : Program)
    (observed : List Dispatch) (ok : accepted revision program observed = true) (index : Nat) :
    (observed[index]?).map (fun entry => entry.frame.exceptionRefs) =
      ((expected revision program)[index]?).map (fun entry => entry.frame.exceptionRefs) := by
  rw [(accepted_iff revision program observed).mp ok]

private def field (json : Json) (name : String) : Except String Json :=
  json.getObjVal? name

/-- The runtime has at most four composition edges. The remaining fuel is
decreased only across edges, matching that bound when decoding for this CLI. -/
private def decodeProgram : Nat → Json → Except String Program
  | 0, _ => .error "program depth exceeds runtime limit"
  | fuel + 1, json => do
    let binding : Binding ← fromJson? (← field json "binding")
    match (← field json "kind").getStr? with
    | .ok "leaf" => return .leaf binding (← fromJson? (← field json "steps"))
    | .ok "composed" =>
      let members ← (← field json "members").getArr?
      let decoded ← members.toList.mapM fun member => do
        let role ← (← field member "role").getStr?
        return (role, ← decodeProgram fuel (← field member "child"))
      return .composed binding (decoded.foldr (fun (role, child) rest => .cons role child rest) .nil)
    | _ => throw "invalid program kind"

/-! A second entry point projects the original graph and transport JSON.
Native content readback supplies the UTF-8 bytes, whose descriptors are checked here. -/

structure Content where
  mediaType : String
  sha256 : String
  byteLength : Nat
deriving DecidableEq, FromJson

def Content.binds (descriptor : Content) (body : String) : Bool :=
  (decide (body.utf8ByteSize = descriptor.byteLength)) &&
    (decide (SHA256.digestUtf8 body = descriptor.sha256))

theorem Content.binds_iff (descriptor : Content) (body : String) :
    descriptor.binds body = true ↔
      body.utf8ByteSize = descriptor.byteLength ∧ SHA256.digestUtf8 body = descriptor.sha256 := by
  simp [Content.binds]

structure Atom where
  key : Key
  kind : String
  responsibilityOwner : String
  content : Content
  references : List Reference
  provenance : Provenance

private def Atom.schemaView (atom : Atom) : CanonicalStateStructural.AtomView :=
  ⟨atom.key, atom.kind, atom.responsibilityOwner, atom.references, atom.provenance⟩

structure ObjectBody where
  descriptor : Content
  body : String
deriving FromJson

structure BoundObjects where
  values : List ObjectBody
  bound : ∀ object ∈ values, object.descriptor.binds object.body = true

private def checkObjects (objects : List ObjectBody) : Except String BoundObjects :=
  if bound : objects.all (fun object => object.descriptor.binds object.body) = true then
    .ok ⟨objects, List.all_eq_true.mp bound⟩
  else
    .error "graph object byte length or SHA-256 differs from descriptor"

structure BoundBody where
  descriptor : Content
  body : String
  bound : descriptor.binds body = true

private def checkBoundBody (descriptor : Content) (body error : String) : Except String BoundBody :=
  if bound : descriptor.binds body = true then
    .ok ⟨descriptor, body, bound⟩
  else
    .error error

structure Graph where
  revision : Nat
  atoms : List Atom
  objects : BoundObjects
  schemaVersion : String

private def stringField (value : Json) (name : String) : Except String String :=
  field value name >>= Json.getStr?

private def expect (condition : Bool) (detail : String) : Except String Unit :=
  if condition then .ok () else .error detail

private def exactFields (value : Json) (keys : List String) : Except String Unit := do
  let fields ← value.getObj?
  expect (fields.size == keys.length && keys.all fields.contains) "unexpected JSON object fields"

private def asciiAlnum (char : Char) : Bool :=
  ('a' ≤ char && char ≤ 'z') || ('A' ≤ char && char ≤ 'Z') || ('0' ≤ char && char ≤ '9')

private def canonicalIdentifier (text : String) : Bool :=
  match text.toList with
  | [] => false
  | first :: rest =>
    asciiAlnum first && text.utf8ByteSize <= 256 &&
      rest.all (fun char => asciiAlnum char || char == '.' || char == '_' || char == ':' || char == '/' || char == '-')

private def identifierField (value : Json) (name : String) : Except String String := do
  let text ← stringField value name
  expect (canonicalIdentifier text) ("invalid canonical identifier: " ++ name)
  return text

private def boundedText (text : String) : Bool :=
  let size := text.foldl (fun count char => count + if char.val > 0xffff then 2 else 1) 0
  !text.isEmpty && size <= 8192

private def boundedTextField (record : Json) (name : String) : Except String String := do
  let text ← stringField record name
  expect (boundedText text) ("invalid bounded text: " ++ name)
  return text

private def safeNatural (value : Json) : Except String Nat := do
  let result ← value.getNat?
  expect (result <= 9007199254740991) "unsafe canonical integer"
  return result

private def canonicalSha (digest : String) : Bool :=
  digest.utf8ByteSize == 64 && digest.toList.all (fun char =>
    ('0' ≤ char && char ≤ '9') || ('a' ≤ char && char ≤ 'f'))

private def validMediaType (text : String) : Bool :=
  let token := fun (value : String) =>
    match value.toList with
    | [] => false
    | first :: rest =>
      asciiAlnum first && rest.all (fun char => asciiAlnum char || "!#$&^_.+-".contains char)
  match text.splitOn "/" with
  | [kind, subtype] => text.utf8ByteSize <= 255 && token kind && token subtype
  | _ => false

private def decodeCanonicalKey (value : Json) : Except String Key := do
  exactFields value ["schemaVersion", "lineageId", "atomUid", "revisionId"]
  return ⟨← identifierField value "schemaVersion", ← identifierField value "lineageId",
    ← identifierField value "atomUid", ← safeNatural (← field value "revisionId")⟩

private def decodeCanonicalReference (value : Json) : Except String Reference := do
  exactFields value ["referenceType", "role", "target"]
  return ⟨← identifierField value "referenceType", ← identifierField value "role",
    ← decodeCanonicalKey (← field value "target")⟩

private def decodeCanonicalContent (value : Json) : Except String Content := do
  exactFields value ["mediaType", "sha256", "byteLength"]
  let mediaType ← stringField value "mediaType"
  let digest ← stringField value "sha256"
  expect (validMediaType mediaType && canonicalSha digest) "invalid canonical content descriptor"
  return ⟨mediaType, digest, ← safeNatural (← field value "byteLength")⟩

private def decodeCanonicalProvenance (value : Json) : Except String Provenance := do
  exactFields value ["mode", "evidenceSha256", "sourceRef"]
  let mode ← stringField value "mode"
  expect (["BOOTSTRAP", "OBSERVATION", "DERIVATION", "MIGRATION"].contains mode &&
      canonicalSha (← stringField value "evidenceSha256")) "invalid canonical provenance"
  match ← field value "sourceRef" with
  | .null => return ⟨mode, none⟩
  | source => return ⟨mode, some (← decodeCanonicalKey source)⟩

private def decodeCanonicalAtom (value : Json) : Except String Atom := do
  exactFields value ["_tag", "contractVersion", "key", "kind", "responsibilityOwner", "content",
    "provenance", "lifecycle", "references"]
  expect ((← stringField value "_tag") == "CanonicalAtomV2" &&
    (← stringField value "contractVersion") == "hswm-canonical-atom/v2" &&
    (← stringField value "lifecycle") == "ADMITTED") "invalid canonical atom envelope"
  let provenance ← decodeCanonicalProvenance (← field value "provenance")
  let references ← (← field value "references").getArr?
  expect (references.size <= 256) "too many canonical atom references"
  return ⟨← decodeCanonicalKey (← field value "key"), ← identifierField value "kind",
    ← identifierField value "responsibilityOwner", ← decodeCanonicalContent (← field value "content"),
    ← references.toList.mapM decodeCanonicalReference, provenance⟩

private def schemaList (record : Json) (name : String) (minimum maximum : Nat)
    (decode : Json → Except String α) : Except String (List α) := do
  let values ← (← field record name).getArr?
  expect (minimum <= values.size && values.size <= maximum) ("invalid canonical schema list: " ++ name)
  values.toList.mapM decode

private def schemaIdentifier (value : Json) : Except String String := do
  let text ← value.getStr?
  expect (canonicalIdentifier text) "invalid canonical schema identifier"
  return text

private def decodeSchemaRole (value : Json) : Except String CanonicalStateStructural.RoleContract := do
  exactFields value ["role", "targetKinds", "minimum", "maximum"]
  return ⟨← identifierField value "role", ← schemaList value "targetKinds" 1 128 schemaIdentifier,
    ← safeNatural (← field value "minimum"), ← safeNatural (← field value "maximum")⟩

private def decodeSchemaReference (value : Json) : Except String CanonicalStateStructural.ReferenceContract := do
  exactFields value ["referenceType", "roles"]
  return ⟨← identifierField value "referenceType", ← schemaList value "roles" 1 128 decodeSchemaRole⟩

private def decodeSchemaKind (value : Json) : Except String CanonicalStateStructural.KindContract := do
  exactFields value ["kind", "form", "revisionPolicy", "allowedOwners", "minimumArity", "referenceContracts"]
  return ⟨← identifierField value "kind", ← stringField value "form", ← stringField value "revisionPolicy",
    ← schemaList value "allowedOwners" 1 128 schemaIdentifier, ← safeNatural (← field value "minimumArity"),
    ← schemaList value "referenceContracts" 0 128 decodeSchemaReference⟩

private def decodeSchemaOwner (value : Json) : Except String String := do
  exactFields value ["address", "obligation"]
  discard (boundedTextField value "obligation")
  identifierField value "address"

def readSchemaContent (body : String) : Except String CanonicalStateStructural.Schema := do
  let value ← StrictJson.parse body
  exactFields value ["_tag", "contractVersion", "schemaVersion", "scientificStatus",
    "bootstrapTrustStatement", "owners", "kinds"]
  expect ((← stringField value "_tag") == "HSWMCanonicalSchemaV2" &&
    (← stringField value "contractVersion") == "hswm-canonical-schema-contract/v2" &&
    (← stringField value "scientificStatus") == "UNJUDGED") "invalid canonical schema envelope"
  discard (boundedTextField value "bootstrapTrustStatement")
  return ⟨← identifierField value "schemaVersion", ← schemaList value "owners" 1 256 decodeSchemaOwner,
    ← schemaList value "kinds" 1 256 decodeSchemaKind⟩

private def uniqueFrom [BEq α] [Hashable α] (seen : Std.HashSet α) : List α → Bool
  | [] => true
  | head :: tail => !seen.contains head && uniqueFrom (seen.insert head) tail

private theorem uniqueFrom_iff [BEq α] [LawfulBEq α] [Hashable α]
    (seen : Std.HashSet α) (values : List α) :
    uniqueFrom seen values = true ↔ values.Nodup ∧ ∀ item ∈ values, item ∉ seen := by
  induction values generalizing seen with
  | nil => simp [uniqueFrom]
  | cons head tail ih =>
    simp only [uniqueFrom, Bool.and_eq_true, Bool.not_eq_true', List.nodup_cons, ih]
    constructor
    · rintro ⟨absent, nodup, tailAbsent⟩
      have external : head ∉ seen := fun member => by
        have found : seen.contains head = true := Std.HashSet.contains_iff_mem.mpr member
        simp [absent] at found
      have distinct : head ∉ tail := fun member =>
        tailAbsent head member Std.HashSet.mem_insert_self
      refine ⟨⟨distinct, nodup⟩, ?_⟩
      intro item member
      rcases List.mem_cons.mp member with rfl | member
      · exact external
      · exact fun h => tailAbsent item member (Std.HashSet.mem_insert.mpr (Or.inr h))
    · rintro ⟨⟨distinct, nodup⟩, external⟩
      have absent : seen.contains head = false := by
        cases found : seen.contains head
        · rfl
        · exact False.elim (external head (by simp) (Std.HashSet.contains_iff_mem.mp found))
      refine ⟨absent, nodup, ?_⟩
      intro item member found
      rcases Std.HashSet.mem_insert.mp found with same | existing
      · have same := beq_iff_eq.mp same
        subst item
        exact distinct member
      · exact external item (List.mem_cons_of_mem head member) existing

private def checkUnique [BEq α] [LawfulBEq α] [Hashable α] (values : List α) (detail : String) :
    Except String (Subtype (fun _ : Unit => values.Nodup)) :=
  if checked : uniqueFrom (∅ : Std.HashSet α) values = true then
    .ok ⟨(), ((uniqueFrom_iff _ _).mp checked).1⟩
  else .error detail

private def exactlyOne (values : List α) (detail : String) : Except String α :=
  match values with
  | [value] => .ok value
  | _ => .error detail

private def exactAtom (graph : Graph) (key : Key) : Except String Atom :=
  exactlyOne (graph.atoms.filter fun atom => decide (atom.key = key)) "missing or duplicate exact graph key"

private def chooseNewer (prior next : Atom) : Atom :=
  if next.key.revisionId > prior.key.revisionId then next else prior

/-- Model of the TypeScript UID filter, lineage check and maximum-revision
scan used for semantic programs and relation heads. -/
def nativeCurrentAtom (atoms : List Atom) (uid : String) : Option Atom :=
  match atoms.filter (fun atom => atom.key.atomUid == uid) with
  | [] => none
  | first :: rest =>
    if rest.all (fun atom => atom.key.schemaVersion == first.key.schemaVersion &&
        atom.key.lineageId == first.key.lineageId) then
      some (rest.foldl chooseNewer first)
    else none

private theorem foldNewer_mem (atoms : List Atom) (first : Atom) :
    atoms.foldl chooseNewer first ∈ first :: atoms := by
  induction atoms generalizing first with
  | nil => simp
  | cons next tail ih =>
    rw [List.foldl_cons]
    by_cases newer : first.key.revisionId < next.key.revisionId
    · rw [show chooseNewer first next = next by simp [chooseNewer, newer]]
      exact List.mem_cons_of_mem first (ih next)
    · rw [show chooseNewer first next = first by simp [chooseNewer, newer]]
      rcases List.mem_cons.mp (ih first) with same | inTail
      · exact List.mem_cons.mpr (Or.inl same)
      · exact List.mem_cons_of_mem first (List.mem_cons_of_mem next inTail)

private theorem foldNewer_max (rest : List Atom) (first atom : Atom)
    (member : atom ∈ first :: rest) :
    atom.key.revisionId ≤ (rest.foldl chooseNewer first).key.revisionId := by
  induction rest generalizing first atom with
  | nil =>
    have same := List.mem_singleton.mp member
    simp [same]
  | cons next tail ih =>
    rw [List.foldl_cons]
    by_cases newer : first.key.revisionId < next.key.revisionId
    · rw [show chooseNewer first next = next by simp [chooseNewer, newer]]
      rcases List.mem_cons.mp member with same | rest
      · rw [same]
        exact Nat.le_trans (Nat.le_of_lt newer) (ih next next (by simp))
      · exact ih next atom rest
    · rw [show chooseNewer first next = first by simp [chooseNewer, newer]]
      rcases List.mem_cons.mp member with same | rest
      · exact ih first atom (List.mem_cons.mpr (Or.inl same))
      · rcases List.mem_cons.mp rest with same | inTail
        · rw [same]
          exact Nat.le_trans (Nat.le_of_not_gt newer) (ih first first (by simp))
        · exact ih first atom (List.mem_cons_of_mem first inTail)

theorem native_current_has_maximal_revision (atoms : List Atom) (uid : String)
    (selected candidate : Atom) (found : nativeCurrentAtom atoms uid = some selected)
    (member : candidate ∈ atoms) (uidMatches : candidate.key.atomUid = uid) :
    candidate.key.revisionId ≤ selected.key.revisionId := by
  have candidateMatch : candidate ∈ atoms.filter (fun item => item.key.atomUid == uid) :=
    List.mem_filter.mpr ⟨member, by simp [uidMatches]⟩
  unfold nativeCurrentAtom at found
  cases scanned : atoms.filter (fun atom => atom.key.atomUid == uid) with
  | nil => simp [scanned] at found
  | cons first tail =>
    rw [scanned] at candidateMatch
    simp only [scanned] at found
    split at found
    · rw [← Option.some.inj found]
      exact foldNewer_max tail first candidate candidateMatch
    · contradiction

private theorem nativeCurrentAtom_mem (atoms : List Atom) (uid : String) (atom : Atom)
    (selected : nativeCurrentAtom atoms uid = some atom) : atom ∈ atoms := by
  unfold nativeCurrentAtom at selected
  cases scanned : atoms.filter (fun atom => atom.key.atomUid == uid) with
  | nil => simp [scanned] at selected
  | cons first tail =>
    simp only [scanned] at selected
    split at selected
    · have member := foldNewer_mem tail first
      rw [Option.some.inj selected, ← scanned] at member
      exact (List.mem_filter.mp member).1
    · contradiction

private theorem filterExact_unique {atoms : List Atom} (unique : (atoms.map (·.key)).Nodup)
    {atom : Atom} (member : atom ∈ atoms) :
    atoms.filter (fun other => decide (other.key = atom.key)) = [atom] := by
  induction atoms with
  | nil => simp at member
  | cons head tail ih =>
    rw [List.map_cons, List.nodup_cons] at unique
    rcases List.mem_cons.mp member with same | member
    · subst head
      have empty : tail.filter (fun other => decide (other.key = atom.key)) = [] := by
        apply List.filter_eq_nil_iff.mpr
        intro other inTail
        intro same
        exact unique.1 (List.mem_map.mpr ⟨other, inTail, of_decide_eq_true same⟩)
      simp [empty]
    · have different : head.key ≠ atom.key := by
        intro same
        exact unique.1 (List.mem_map.mpr ⟨atom, member, same.symm⟩)
      simp [different, ih unique.2 member]

/-- A checked current reference must name the native selection and an
unambiguous exact key. -/
private def currentAtom (graph : Graph) (key : Key) : Except String Atom := do
  let some head := nativeCurrentAtom graph.atoms key.atomUid
    | throw "missing or ambiguous current graph UID"
  expect (decide (head.key = key)) "stale current graph key"
  let _ ← exactAtom graph key
  return head

theorem current_atom_agrees_with_native (graph : Graph) (key : Key) (atom : Atom)
    (unique : (graph.atoms.map (·.key)).Nodup) :
    currentAtom graph key = .ok atom ↔
      nativeCurrentAtom graph.atoms key.atomUid = some atom ∧ atom.key = key := by
  unfold currentAtom
  cases scanned : nativeCurrentAtom graph.atoms key.atomUid with
  | none => simp
  | some head =>
    by_cases same : head.key = key
    · have singleton := filterExact_unique unique (nativeCurrentAtom_mem _ _ _ scanned)
      rw [same] at singleton
      simp [same, expect, exactAtom, singleton, exactlyOne, bind, pure, Except.bind, Except.pure]
      rintro rfl
      exact same
    · simp [same, expect, bind, Except.bind]
      rintro rfl
      exact same

/-- Map construction in the native frame reader returns the last insertion
under a key. Valid snapshots have unique exact keys. -/
def nativeExactAtom (atoms : List Atom) (key : Key) : Option Atom :=
  (atoms.filter (fun atom => decide (atom.key = key))).getLast?

theorem exact_atom_agrees_with_native (graph : Graph) (key : Key)
    (unique : (graph.atoms.map (·.key)).Nodup) :
    (exactAtom graph key).toOption = nativeExactAtom graph.atoms key := by
  unfold exactAtom nativeExactAtom
  cases kept : graph.atoms.filter (fun atom => decide (atom.key = key)) with
  | nil => rfl
  | cons head tail =>
    have matched : head ∈ graph.atoms.filter (fun atom => decide (atom.key = key)) := by rw [kept]; simp
    obtain ⟨inGraph, isKey⟩ := List.mem_filter.mp matched
    have singleton := filterExact_unique unique inGraph
    rw [of_decide_eq_true isKey, kept] at singleton
    simp at singleton
    simp [singleton, exactlyOne, Except.toOption]

private def bodyFor (graph : Graph) (content : Content) : Except String String := do
  let object ← exactlyOne (graph.objects.values.filter fun object => decide (object.descriptor = content))
    "graph object is missing or duplicated"
  -- Native TextDecoder strips one leading UTF-8 BOM when reading semantic text.
  return if object.body.startsWith (String.singleton (Char.ofNat 0xfeff)) then
    (object.body.drop 1).toString
  else object.body

private def ordinaryReferences (atom : Atom) : List Reference :=
  atom.references.filter fun reference => reference.referenceType != "hswm:reference:supersedes"

private def orderedRole (reference : Reference) (target : Atom) : OrderedRole :=
  ⟨reference.referenceType, reference.role, target.key, target.responsibilityOwner, target.content.sha256⟩

private def expectedRoles (graph : Graph) (atom : Atom) : Except String (List OrderedRole) :=
  (ordinaryReferences atom).mapM fun ref =>
    (exactAtom graph ref.target).map (orderedRole ref)

def nativeOrderedRoles (graph : Graph) (atom : Atom) : Option (List OrderedRole) :=
  (ordinaryReferences atom).mapM fun ref =>
    (nativeExactAtom graph.atoms ref.target).map (orderedRole ref)

theorem ordered_roles_agree_with_native (graph : Graph) (atom : Atom)
    (unique : (graph.atoms.map (·.key)).Nodup) :
    (expectedRoles graph atom).toOption = nativeOrderedRoles graph atom := by
  unfold expectedRoles nativeOrderedRoles
  generalize ordinaryReferences atom = refs
  induction refs with
  | nil => rfl
  | cons reference rest ih =>
    have agrees := (exact_atom_agrees_with_native graph reference.target unique).symm
    cases found : exactAtom graph reference.target <;>
      cases tail : rest.mapM (fun ref => (exactAtom graph ref.target).map (orderedRole ref)) <;>
        simp_all [List.mapM_cons, Except.toOption, Except.map, bind, pure, Except.bind, Except.pure] <;> rw [← ih] <;> rfl

private def readSemanticPayload (graph : Graph) (atom : Atom) : Except String Json := do
  expect (atom.content.byteLength <= 65536) "semantic relation payload exceeds its size bound"
  let semantic ← StrictJson.parse (← bodyFor graph atom.content)
  let fields := ["semanticText", "disposition", "uncertainty", "exceptionRefs", "trace", "outcome"]
  match field semantic "revisionEvidence" with
  | .error _ => exactFields semantic fields
  | .ok value =>
    exactFields semantic ("revisionEvidence" :: fields)
    let descriptor ← decodeCanonicalContent value
    expect (descriptor.mediaType == "application/vnd.hswm.llm-semantic-revision-v1+json" &&
      descriptor.byteLength > 0 && descriptor.byteLength <= 1048576) "invalid semantic revision evidence descriptor"
  for name in ["semanticText", "disposition", "uncertainty"] do
    discard (boundedTextField semantic name)
  let exceptions : List String ← fromJson? (← field semantic "exceptionRefs")
  expect (exceptions.all boundedText) "invalid semantic exception reference"
  let _ ← checkUnique exceptions "duplicate semantic exception reference"
  return semantic

private def expectedFrame (graph : Graph) (key : Key) (event : String) : Except String LeafFrame := do
  let atom ← currentAtom graph key
  expect (atom.kind == "semantic_relation" && atom.content.mediaType ==
    "application/vnd.hswm.llm-semantic-relation-v1+json") "invalid relation target"
  let semantic ← readSemanticPayload graph atom
  let roles ← expectedRoles graph atom
  let exceptions : List String ← fromJson? (← field semantic "exceptionRefs")
  expect (["subject", "context", "evidence"].all fun role => roles.any (·.role == role))
    "relation lacks required roles"
  expect (exceptions.all fun id => roles.any fun role => role.role == "exception" && role.key.atomUid == id)
    "exception is not a retained exception role"
  return ⟨atom.key, atom.responsibilityOwner, event, roles, exceptions⟩

private def checkFormation (graph : Graph) (members tail : List Reference) : Except String Unit :=
  match tail with
  | [] => .ok ()
  | context :: offers => do
    let kind := "hswm:composed-program:formation"
    expect (context.referenceType == kind && context.role == "context" &&
      members.length >= 3 && members.length <= 4 && offers.length == members.length &&
      decide ((members.map (·.target)).Nodup)) "invalid ordered coalition formation bindings"
    let _ ← currentAtom graph context.target
    for (member, offered) in members.zip offers do
      expect (offered.referenceType == kind && offered.role == "offer") "missing ordered coalition offer"
      let child ← currentAtom graph member.target
      let offer ← currentAtom graph offered.target
      let ties := offer.references.filter (·.referenceType == "hswm:coalition:binding")
      expect (offer.kind == "semantic_coalition_offer" && offer.responsibilityOwner == child.responsibilityOwner &&
        ties.length == 2 && ties.any (fun ref => ref.role == "context" && decide (ref.target = context.target)) &&
        ties.any (fun ref => ref.role == "member" && decide (ref.target = member.target)))
        "coalition offer differs from its member, owner or context"

private def decodeGraphProgram (graph : Graph) : Nat → Key → Except String Program
  | 0, _ => .error "serialized graph composition exceeds permitted depth"
  | fuel + 1, key => do
    let atom ← currentAtom graph key
    expect (atom.kind == "semantic_program" && atom.content.byteLength <= 32768) "invalid program atom"
    let binding : Binding := ⟨atom.key, atom.responsibilityOwner, atom.content.sha256⟩
    let payload ← StrictJson.parse (← bodyFor graph atom.content)
    let version ← stringField payload "contract"
    let references := ordinaryReferences atom
    if version == "hswm-semantic-program/v1" then
      expect (atom.content.mediaType == "application/vnd.hswm.semantic-program-v1+json") "wrong leaf media type"
      exactFields payload ["contract", "steps"]
      let steps := (← (← field payload "steps").getArr?).toList
      expect (!steps.isEmpty && steps.length <= 16 && steps.length == references.length) "wrong leaf reference count"
      let decoded ← (steps.zip references).mapM fun (step, ref) => do
        exactFields step ["role", "event", "kernelId", "opcode"]
        let role ← identifierField step "role"
        let event ← boundedTextField step "event"
        let _ ← identifierField step "kernelId"
        let opcode ← stringField step "opcode"
        expect (ref.referenceType == "hswm:semantic-program:target" && ref.role == role &&
          opcode == "LLM_SEMANTIC_PREDICT_V1") "wrong ordered leaf role or opcode"
        return Step.mk role (← expectedFrame graph ref.target event)
      expect (decide ((decoded.map (·.role)).Nodup)) "duplicate leaf role"
      return .leaf binding decoded
    else if version == "hswm-composed-semantic-program/v1" then
      expect (atom.content.mediaType == "application/vnd.hswm.composed-semantic-program-v1+json") "wrong composition media type"
      exactFields payload ["contract", "members"]
      let roles : List String ← fromJson? (← field payload "members")
      let memberRefs := references.take roles.length
      expect (!roles.isEmpty && roles.length <= 16 && memberRefs.length == roles.length &&
        roles.all canonicalIdentifier && decide roles.Nodup) "wrong member count or duplicate member role"
      checkFormation graph memberRefs (references.drop roles.length)
      let children ← (roles.zip memberRefs).mapM fun (role, ref) => do
        expect (ref.referenceType == "hswm:composed-program:member" && ref.role == role)
          "ordered graph members differ from their program roles"
        return (role, ← decodeGraphProgram graph fuel ref.target)
      return .composed binding (children.foldr (fun (role, child) rest => .cons role child rest) .nil)
    else
      throw "unknown serialized graph program contract"

private def projectEvent (inputEvent : Option String) (event : String) : Except String String :=
  match inputEvent with
  | none => .ok event
  | some input => do
    let decoded ← StrictJson.parse event
    let stepEvent ← stringField decoded "stepEvent"
    let expected := Json.mkObj [("contract", toJson "hswm-composed-episode-event/v1"),
      ("stepEvent", toJson stepEvent), ("inputEvent", toJson input)]
    expect (decoded.compress == expected.compress) "posted episode event differs from its supplied input"
    return stepEvent

structure NativeFrame where
  executionId : String
  event : String
  revision : Json
  relation : Json
  roles : Json
  priorEvidence : Json
  sha256 : String
  start : String.Pos.Raw
  stop : String.Pos.Raw

def NativeFrame.preimage (frame : NativeFrame) (request : String) : String :=
  String.Pos.Raw.extract request frame.start frame.stop ++ "}"

open Std.Internal.Parsec Std.Internal.Parsec.String in
private def nativeFrameParser : Parser NativeFrame := do
  let position : Parser String.Pos.Raw := fun input => .success input input.2.offset
  let stringValue := StrictJson.quotedString
  skipString "{\"contract\":\"hswm-llm-semantic-predict/v1\",\"executionId\":"
  let executionId ← stringValue
  skipString ",\"frame\":"
  let start ← position
  -- The native writer appends frameSha256 as the final frame field. Use its
  -- actual preimage span to preserve nested key order and UTF-8 escapes.
  skipString "{\"event\":"
  let event ← stringValue
  skipString ",\"stateRevision\":"
  let revision ← StrictJson.value 2
  skipString ",\"relation\":"
  let relation ← StrictJson.value 2
  skipString ",\"roles\":"
  let roles ← StrictJson.value 2
  skipString ",\"priorEvidence\":"
  let priorEvidence ← StrictJson.value 2
  let stop ← position
  skipString ",\"frameSha256\":"
  let sha256 ← stringValue
  skipString "},\"requiredOutput\":{\"prediction\":\"string\",\"uncertainty\":\"string\"}}"
  eof
  return ⟨executionId, event, revision, relation, roles, priorEvidence, sha256, start, stop⟩

def readNativeFrame (request : String) : Except String NativeFrame :=
  nativeFrameParser.run request

structure BoundFrame (request : String) where
  native : NativeFrame
  parsed : readNativeFrame request = .ok native
  digest : SHA256.digestUtf8 (native.preimage request) = native.sha256

private def checkFrame (request : String) : Except String (BoundFrame request) :=
  match parsed : readNativeFrame request with
  | .error detail => .error ("invalid native prediction frame: " ++ detail)
  | .ok native =>
    if digest : SHA256.digestUtf8 (native.preimage request) = native.sha256 then
      .ok ⟨native, parsed, digest⟩
    else
      .error "native frame SHA-256 differs from exact request frame bytes"

private def priorStatus := "CALLER_DECLARED_NOT_INDEPENDENTLY_VERIFIED"

private def evidenceRecord (graph : Graph) (descriptor : Content) (mediaType : String) :
    Except String Json := do
  expect (descriptor.mediaType == mediaType && descriptor.byteLength > 0 && descriptor.byteLength <= 1048576)
    "invalid prior evidence content descriptor"
  StrictJson.parse (← bodyFor graph descriptor)

private def priorEvidence (graph : Graph) (semantic : Json) : Except String Json := do
  let traceRef ← field semantic "trace"
  let outcomeRef ← field semantic "outcome"
  match traceRef, outcomeRef with
  | .null, .null => return .null
  | .null, _ | _, .null => throw "prior trace and outcome must be paired"
  | _, _ =>
    let traceDescriptor : Content ← fromJson? traceRef
    let outcomeDescriptor : Content ← fromJson? outcomeRef
    let trace ← evidenceRecord graph traceDescriptor "application/vnd.hswm.llm-semantic-trace-v1+json"
    let outcome ← evidenceRecord graph outcomeDescriptor "application/vnd.hswm.llm-semantic-outcome-v1+json"
    let prediction ← boundedTextField trace "prediction"
    let uncertainty ← boundedTextField trace "uncertainty"
    let observed ← boundedTextField outcome "observed"
    let source ← boundedTextField outcome "source"
    let predictionSha256 ← stringField trace "predictionSha256"
    expect ((← stringField trace "contract") == "hswm-llm-semantic-trace/v1" &&
      (← stringField outcome "contract") == "hswm-llm-semantic-outcome/v1" &&
      (← stringField outcome "traceSha256") == traceDescriptor.sha256 &&
      (← stringField outcome "predictionSha256") == predictionSha256 &&
      (← stringField outcomeRef "status") == priorStatus &&
      (← stringField outcome "status") == priorStatus &&
      SHA256.digestUtf8 prediction == predictionSha256) "prior trace and outcome are not bound"
    return Json.mkObj [("prediction", toJson prediction), ("uncertainty", toJson uncertainty),
      ("observed", toJson observed), ("source", toJson source), ("status", toJson priorStatus)]

structure RelationEvidence where
  semantic : Json
  prior : Json

def relationEvidenceFor (graph : Graph) (key : Key) : Except String RelationEvidence := do
  let atom ← exactAtom graph key
  let semantic ← readSemanticPayload graph atom
  return ⟨semantic, ← priorEvidence graph semantic⟩

structure BoundRelationEvidence (graph : Graph) (key : Key) (posted : Json) where
  expected : RelationEvidence
  replayed : relationEvidenceFor graph key = .ok expected
  samePayload : posted.compress = expected.prior.compress

private def checkRelationEvidence (graph : Graph) (key : Key) (semantic posted : Json) :
    Except String (BoundRelationEvidence graph key posted) :=
  match replayed : relationEvidenceFor graph key with
  | .error detail => .error detail
  | .ok expected => do
    expect (semantic.compress == expected.semantic.compress)
      "posted relation payload differs from its graph object"
    if samePayload : posted.compress = expected.prior.compress then
      return ⟨expected, replayed, samePayload⟩
    else
      throw "posted prior evidence differs from the stored trace and outcome"

structure BoundDispatch (graph : Graph) where
  dispatch : Dispatch
  postedBody : String
  storedTraceBody : String
  requestBody : BoundBody
  frame : BoundFrame requestBody.body
  priorEvidence : BoundRelationEvidence graph dispatch.frame.relationKey frame.native.priorEvidence

private def decodePosted (graph : Graph) (inputEvent : Option String) (observation : Json) :
    Except String (BoundDispatch graph) := do
  let postedBody ← stringField observation "posted"
  let transport ← StrictJson.parse postedBody
  let messages := (← (← field transport "messages").getArr?).toList
  let message ← exactlyOne messages "expected a single posted message"
  expect ((← stringField message "role") == "user") "posted message role differs"
  let body ← stringField message "content"
  expect (body == (← stringField observation "storedRequest")) "posted content differs from the stored native request bytes"
  let traceBody ← stringField observation "storedTrace"
  let storedTrace ← StrictJson.parse traceBody
  expect ((← stringField storedTrace "contract") == "hswm-llm-semantic-trace/v1") "wrong native trace contract"
  let descriptor : Content ← fromJson? (← field storedTrace "request")
  expect (descriptor.mediaType ==
    "application/vnd.hswm.llm-semantic-request-v1+json") "trace does not name a prediction request"
  let requestBody ← checkBoundBody descriptor body "stored request byte length or SHA-256 differs from trace descriptor"
  let frame ← checkFrame requestBody.body
  let native := frame.native
  let revision ← native.revision.getNat?
  let relation := native.relation
  let key : Key ← fromJson? (← field relation "key")
  let traceKey : Key ← fromJson? (← field storedTrace "relationKey")
  expect (!native.executionId.isEmpty && native.executionId == (← stringField storedTrace "executionId") &&
    native.event == (← stringField storedTrace "event") && decide (key = traceKey) &&
    native.sha256 == (← stringField storedTrace "frameSha256")) "posted frame differs from its stored trace"
  let semantic ← field relation "semantic"
  let evidence ← checkRelationEvidence graph key semantic native.priorEvidence
  let references : List String ← fromJson? (← field semantic "exceptionRefs")
  let roles ← native.roles.getArr?
  let selected ← roles.toList.mapM fun wireRole => do
    let role : OrderedRole ← fromJson? wireRole
    let participant ← exactAtom graph role.key
    expect ((← stringField wireRole "contentUtf8") == (← bodyFor graph participant.content))
      "posted role text differs from its graph object"
    return role
  let path : List String ← fromJson? (← field observation "path")
  let ancestry : List Binding ← fromJson? (← field observation "ancestry")
  let stepEvent ← projectEvent inputEvent native.event
  let leaf : LeafFrame := ⟨key, ← stringField relation "owner", stepEvent, selected, references⟩
  return ⟨⟨path, ancestry, revision, leaf⟩, postedBody, traceBody, requestBody, frame, evidence⟩

structure RawProjection where
  graph : Graph
  program : Program
  transports : List (BoundDispatch graph)
  keysUnique : (graph.atoms.map (·.key)).Nodup
  graphBody : String

def RawProjection.revision (projection : RawProjection) : Nat :=
  projection.graph.revision

def RawProjection.objects (projection : RawProjection) : BoundObjects :=
  projection.graph.objects

def RawProjection.observed (projection : RawProjection) : List Dispatch :=
  projection.transports.map (·.dispatch)

def rawContract := "hswm-composed-semantic-raw-witness/v1"

def schemaRawContract := "hswm-composed-semantic-raw-witness/v2"

def journalRawContract := "hswm-composed-semantic-raw-witness/v3"

def replayRawContract := "hswm-composed-semantic-raw-witness/v4"

def grantRawContract := "hswm-composed-semantic-raw-witness/v5"

def transportRawContract := "hswm-composed-semantic-raw-witness/v6"

private def projectRawWitnessCore (input : Json) : Except String RawProjection := do
  let inputEvent ← match field input "inputEvent" with
    | .error _ => .ok none
    | .ok value => some <$> value.getStr?
  let graphBody ← stringField input "graph"
  let state ← StrictJson.parse graphBody
  exactFields state ["schemaVersion", "revision", "bootstrapClosed", "atoms", "acceptedTransitionIds"]
  let schemaVersion ← identifierField state "schemaVersion"
  let revision ← safeNatural (← field state "revision")
  let bootstrapClosed ← (← field state "bootstrapClosed").getBool?
  let transitions : List String ← fromJson? (← field state "acceptedTransitionIds")
  expect (transitions.length == revision && bootstrapClosed == (revision > 0) &&
    transitions.all canonicalIdentifier) "inconsistent canonical transition history"
  let _ ← checkUnique transitions "duplicate canonical transition ID"
  let atoms ← (← (← field state "atoms").getArr?).toList.mapM decodeCanonicalAtom
  expect (atoms.all (fun atom => atom.key.schemaVersion == schemaVersion)) "canonical atom schema version mismatch"
  let distinct ← checkUnique (atoms.map (·.key)) "duplicate canonical graph key"
  let objects ← checkObjects (← fromJson? (← field input "objects"))
  let graph : Graph := ⟨revision, atoms, objects, schemaVersion⟩
  let key ← decodeCanonicalKey (← field input "root")
  let program ← decodeGraphProgram graph 5 key
  let dispatch := expected graph.revision program
  expect (!dispatch.isEmpty && dispatch.length <= 16) "serialized witness has invalid step count"
  let observed := (← (← field input "observed").getArr?).toList
  expect (observed.length <= 16) "too many wire observations"
  return ⟨graph, program, ← observed.mapM (decodePosted graph inputEvent), distinct.property, graphBody⟩

def projectRawWitness (input : Json) : Except String RawProjection := do
  expect ((← stringField input "contract") == rawContract) "invalid serialized witness contract"
  projectRawWitnessCore input

structure SchemaBoundProjection (expectedSha256 : String) where
  raw : RawProjection
  source : BoundBody
  schema : CanonicalStateStructural.Schema
  anchored : source.descriptor.sha256 = expectedSha256
  parsed : readSchemaContent source.body = .ok schema
  valid : CanonicalStateStructural.validateState schema raw.graph.schemaVersion
    (raw.graph.atoms.map Atom.schemaView) = .ok ()

private def projectWithPinnedSchema (expectedSha256 : String) (input : Json) :
    Except String (SchemaBoundProjection expectedSha256) := do
  expect (canonicalSha expectedSha256) "invalid trusted schema SHA-256"
  let source ← field input "schema"
  exactFields source ["descriptor", "body"]
  let descriptor ← decodeCanonicalContent (← field source "descriptor")
  expect (descriptor.mediaType == "application/vnd.hswm.canonical-schema-v2+json" &&
    descriptor.byteLength <= 16777216) "invalid canonical schema content descriptor"
  if anchored : descriptor.sha256 = expectedSha256 then
    let body ← stringField source "body"
    if bound : descriptor.binds body = true then
      match parsed : readSchemaContent body with
      | .error detail => throw detail
      | .ok schema =>
        let raw ← projectRawWitnessCore input
        match valid : CanonicalStateStructural.validateState schema raw.graph.schemaVersion
          (raw.graph.atoms.map Atom.schemaView) with
        | .error detail => throw detail
        | .ok () => return ⟨raw, ⟨descriptor, body, bound⟩, schema, anchored, parsed, valid⟩
    else throw "schema bytes differ from their descriptor"
  else throw "schema descriptor differs from the trusted SHA-256"

def projectSchemaBoundWitness (expectedSha256 : String) (input : Json) :
    Except String (SchemaBoundProjection expectedSha256) := do
  expect ((← stringField input "contract") == schemaRawContract) "expected schema-bound raw witness"
  projectWithPinnedSchema expectedSha256 input

def schemaRawAccepted (expectedSha256 : String) (input : Json) : Except String Bool :=
  (projectSchemaBoundWitness expectedSha256 input).map fun projection =>
    accepted projection.raw.revision projection.raw.program projection.raw.observed

/-- A successful v2 verdict uses the same schema bytes that match the
out-of-band digest, and runs the schema-dependent state checks on its graph. -/
theorem schema_accepted_binds_valid_graph (expectedSha256 : String) (input : Json)
    (ok : schemaRawAccepted expectedSha256 input = .ok true) :
    ∃ projection, projectSchemaBoundWitness expectedSha256 input = .ok projection ∧
      SHA256.digestUtf8 projection.source.body = expectedSha256 ∧
      readSchemaContent projection.source.body = .ok projection.schema ∧
      CanonicalStateStructural.validateState projection.schema projection.raw.graph.schemaVersion
        (projection.raw.graph.atoms.map Atom.schemaView) = .ok () := by
  unfold schemaRawAccepted at ok
  cases targeted : projectSchemaBoundWitness expectedSha256 input with
  | error detail => simp [targeted, Except.map] at ok
  | ok projection =>
    have digest := ((Content.binds_iff _ _).mp projection.source.bound).2
    exact ⟨projection, rfl, digest.trans projection.anchored, projection.parsed, projection.valid⟩

structure JournalHead where
  lineageId : String
  schemaVersion : String
  schemaContent : Content
  stateRevision : Nat
  resultingStateSha256 : String

private def journalRecordMediaType := "application/vnd.hswm.canonical-atom-v2-state-journal+json"

private def decodeJournalHead (value : Json) : Except String JournalHead := do
  exactFields value ["_tag", "contractVersion", "encoding", "journalLineageId", "schema", "stateRevision",
    "predecessor", "receipt", "writeBindings", "previousStateSha256", "resultingStateSha256", "durability"]
  expect ((← stringField value "_tag") == "CanonicalAtomV2StateJournalCommit" &&
    (← stringField value "contractVersion") == "hswm-canonical-atom-v2-state-journal/v1" &&
    (← stringField value "encoding") == "hswm-canonical-json/v1" &&
    (← stringField value "durability") == "LOCAL_PREDECESSOR_BOUND_JOURNAL_V1_NOT_CANONICAL_PERMIT_NOT_LEARNING")
    "invalid canonical journal commit head"
  let lineageId ← identifierField value "journalLineageId"
  let revision ← safeNatural (← field value "stateRevision")
  let prior ← decodeCanonicalContent (← field value "predecessor")
  let stateSha256 ← stringField value "resultingStateSha256"
  expect (revision > 0 && prior.mediaType == journalRecordMediaType &&
    canonicalSha (← stringField value "previousStateSha256") && canonicalSha stateSha256)
    "invalid journal state commitment"
  let schema ← field value "schema"
  exactFields schema ["schemaVersion", "content"]
  return ⟨lineageId, ← identifierField schema "schemaVersion",
    ← decodeCanonicalContent (← field schema "content"), revision, stateSha256⟩

def readJournalHead (body : String) : Except String JournalHead :=
  StrictJson.parse body >>= decodeJournalHead

structure JournalBoundProjection (expectedSchema expectedHead : String) where
  schemaBound : SchemaBoundProjection expectedSchema
  source : BoundBody
  head : JournalHead
  anchored : source.descriptor.sha256 = expectedHead
  parsed : readJournalHead source.body = .ok head
  schemaVersionMatches : head.schemaVersion = schemaBound.raw.graph.schemaVersion
  schemaContentMatches : head.schemaContent = schemaBound.source.descriptor
  revisionMatches : head.stateRevision = schemaBound.raw.graph.revision
  graphMatches : SHA256.digestUtf8 schemaBound.raw.graphBody = head.resultingStateSha256

private def projectWithPinnedJournal (expectedSchema expectedHead : String) (input : Json) :
    Except String (JournalBoundProjection expectedSchema expectedHead) := do
  expect (canonicalSha expectedHead) "invalid trusted journal head SHA-256"
  let source ← field input "journalHead"
  exactFields source ["descriptor", "body"]
  let descriptor ← decodeCanonicalContent (← field source "descriptor")
  expect (descriptor.mediaType == journalRecordMediaType && descriptor.byteLength > 0 &&
    descriptor.byteLength <= 1048576) "invalid journal head content descriptor"
  let source ← checkBoundBody descriptor (← stringField source "body")
    "journal head bytes differ from their descriptor"
  if anchored : source.descriptor.sha256 = expectedHead then
    match parsed : readJournalHead source.body with
    | .error detail => throw detail
    | .ok head =>
      let schemaBound ← projectWithPinnedSchema expectedSchema input
      if schemas : head.schemaVersion = schemaBound.raw.graph.schemaVersion ∧
          head.schemaContent = schemaBound.source.descriptor then
        if revision : head.stateRevision = schemaBound.raw.graph.revision then
          if graph : SHA256.digestUtf8 schemaBound.raw.graphBody = head.resultingStateSha256 then
            return ⟨schemaBound, source, head, anchored, parsed, schemas.1, schemas.2, revision, graph⟩
          else throw "execution graph differs from the pinned journal state commitment"
        else throw "execution graph revision differs from the pinned journal head"
      else throw "pinned journal head binds a different schema"
  else throw "journal descriptor differs from the trusted head SHA-256"

def projectJournalBoundWitness (expectedSchema expectedHead : String) (input : Json) :
    Except String (JournalBoundProjection expectedSchema expectedHead) := do
  expect ((← stringField input "contract") == journalRawContract) "expected journal-bound raw witness"
  projectWithPinnedJournal expectedSchema expectedHead input

def journalRawAccepted (expectedSchema expectedHead : String) (input : Json) : Except String Bool :=
  (projectJournalBoundWitness expectedSchema expectedHead input).map fun projection =>
    accepted projection.schemaBound.raw.revision projection.schemaBound.raw.program projection.schemaBound.raw.observed

/-- The accepted execution graph uses the exact state bytes named by an
independently pinned journal commit, with the same schema and revision. -/
theorem journal_accepted_binds_recovered_graph (expectedSchema expectedHead : String) (input : Json)
    (ok : journalRawAccepted expectedSchema expectedHead input = .ok true) :
    ∃ projection, projectJournalBoundWitness expectedSchema expectedHead input = .ok projection ∧
      SHA256.digestUtf8 projection.source.body = expectedHead ∧
      readJournalHead projection.source.body = .ok projection.head ∧
      projection.head.schemaVersion = projection.schemaBound.raw.graph.schemaVersion ∧
      projection.head.schemaContent = projection.schemaBound.source.descriptor ∧
      projection.head.stateRevision = projection.schemaBound.raw.graph.revision ∧
      SHA256.digestUtf8 projection.schemaBound.raw.graphBody = projection.head.resultingStateSha256 := by
  unfold journalRawAccepted at ok
  cases targeted : projectJournalBoundWitness expectedSchema expectedHead input with
  | error detail => simp [targeted, Except.map] at ok
  | ok projection =>
    have digest := ((Content.binds_iff _ _).mp projection.source.bound).2
    exact ⟨projection, rfl, digest.trans projection.anchored, projection.parsed,
      projection.schemaVersionMatches, projection.schemaContentMatches, projection.revisionMatches,
      projection.graphMatches⟩

deriving instance FromJson, ToJson for JournalAdapter.Key, JournalAdapter.Guard, JournalAdapter.Receipt

private def journalDescriptor (content : Content) : DurablePreservation.Descriptor :=
  ⟨content.mediaType, content.byteLength, content.sha256⟩

private def journalKey (key : Key) : JournalAdapter.Key :=
  ⟨key.schemaVersion, key.lineageId, key.atomUid, key.revisionId⟩

private def utf8Bytes (value : String) : DurablePreservation.Bytes :=
  value.toUTF8.data.toList

/-- Canonical state fields contain bounded ASCII identifiers and exact natural
numbers. Atom envelopes independently round-trip before they are inserted. -/
def replayGraphBody (state : JournalAdapter.State) : Except String String := do
  let atoms ← state.atoms.mapM (StrictJson.parse ·.envelopeUtf8)
  return (Json.mkObj [("schemaVersion", toJson state.schemaVersion), ("revision", toJson state.revision),
    ("bootstrapClosed", toJson state.bootstrapClosed), ("atoms", .arr atoms.toArray),
    ("acceptedTransitionIds", toJson state.acceptedTransitionIds)]).compress

private def replayRecordSource (value : Json) : Except String BoundBody := do
  exactFields value ["descriptor", "body"]
  let descriptor ← decodeCanonicalContent (← field value "descriptor")
  expect (descriptor.mediaType == journalRecordMediaType && descriptor.byteLength > 0 &&
    descriptor.byteLength <= 1048576) "invalid replay record descriptor"
  checkBoundBody descriptor (← stringField value "body") "replay record bytes differ from their descriptor"

private def replaySchemaBinding (value : Json) : Except String JournalReplay.SchemaBinding := do
  exactFields value ["schemaVersion", "content"]
  return ⟨← identifierField value "schemaVersion", journalDescriptor (← decodeCanonicalContent (← field value "content"))⟩

private def replayGenesis (active : JournalReplay.SchemaBinding) (schemaBody : String) (source : BoundBody) :
    Except String (JournalAdapter.State × JournalReplay.Head) := do
  let value ← StrictJson.parse source.body
  exactFields value ["_tag", "contractVersion", "encoding", "journalLineageId", "schema", "stateRevision",
    "bootstrapClosed", "predecessor", "resultingStateSha256"]
  expect (value.compress == source.body &&
    (← stringField value "_tag") == "CanonicalAtomV2StateJournalGenesis" &&
    (← stringField value "contractVersion") == "hswm-canonical-atom-v2-state-journal/v1" &&
    (← stringField value "encoding") == "hswm-canonical-json/v1" &&
    (← safeNatural (← field value "stateRevision")) == 0 &&
    !(← (← field value "bootstrapClosed").getBool?) &&
    (← field value "predecessor").compress == "null") "invalid replay genesis record"
  let schema ← replaySchemaBinding (← field value "schema")
  expect (JournalReplay.schemaMatches active schema) "replay genesis names a different schema"
  let lineage ← identifierField value "journalLineageId"
  let state : JournalAdapter.State := ⟨active.schemaVersion, schemaBody, 0, false, [], []⟩
  let body ← replayGraphBody state
  expect (SHA256.digestUtf8 body == (← stringField value "resultingStateSha256"))
    "replay genesis does not commit the empty state"
  return ⟨state, ⟨JournalAdapter.native state, journalDescriptor source.descriptor, lineage, schema⟩⟩

private def replayWrite (envelopes : BoundObjects) (value : Json) :
    Except String (JournalDecode.DecodedWrite × CanonicalStateStructural.AtomView) := do
  exactFields value ["key", "payload", "envelope"]
  let key ← decodeCanonicalKey (← field value "key")
  let payload ← decodeCanonicalContent (← field value "payload")
  let expected ← decodeCanonicalContent (← field value "envelope")
  let object ← exactlyOne (envelopes.values.filter fun object => decide (object.descriptor = expected))
    "replay write envelope is absent or duplicated"
  let parsed ← StrictJson.parse object.body
  let atom ← decodeCanonicalAtom parsed
  let image : JournalAdapter.Atom := ⟨journalKey atom.key, object.body, journalDescriptor atom.content⟩
  return (⟨image, journalDescriptor object.descriptor, journalDescriptor expected, journalKey key,
    journalDescriptor payload, utf8Bytes object.body, utf8Bytes parsed.compress⟩, atom.schemaView)

private def digits (text : String) (width : Nat) : Option Nat :=
  if text.utf8ByteSize == width && text.toList.all (fun char => '0' ≤ char && char ≤ '9') then
    text.toNat?
  else none

private def validUtcMillis (text : String) : Bool :=
  let parsed : Option Bool := do
    let [date, time] := text.splitOn "T" | none
    let [year, month, day] := date.splitOn "-" | none
    let [hour, minute, rest] := time.splitOn ":" | none
    let [second, milliUtc] := rest.splitOn "." | none
    if milliUtc.utf8ByteSize != 4 || !milliUtc.endsWith "Z" then none else
      let year ← digits year 4
      let month ← digits month 2
      let day ← digits day 2
      let hour ← digits hour 2
      let minute ← digits minute 2
      let second ← digits second 2
      let _ ← digits (milliUtc.take 3).toString 3
      let leap := year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
      let maximum : Nat := if month == 2 then (if leap then 29 else 28)
        else if ([4, 6, 9, 11] : List Nat).contains month then 30 else 31
      return month >= 1 && month <= 12 && day >= 1 && day <= maximum &&
        hour < 24 && minute < 60 && second < 60
  parsed.getD false

private def replayReceipt (value : Json) : Except String JournalAdapter.Receipt := do
  exactFields value ["_tag", "contractVersion", "transitionId", "schemaVersion", "previousStateRevision",
    "nextStateRevision", "readSet", "writeSet", "traceRef", "guard", "actorClaim", "authorizationRef",
    "scope", "decidedAt", "decision", "provenanceSha256"]
  expect ((← stringField value "_tag") == "CanonicalAtomV2EffectReceipt" &&
    (← stringField value "contractVersion") == "hswm-canonical-effect-receipt/v2" &&
    (← field value "traceRef").compress == "null" && canonicalSha (← stringField value "provenanceSha256"))
    "invalid replay receipt envelope"
  for name in ["transitionId", "schemaVersion", "actorClaim", "authorizationRef", "scope"] do
    discard (identifierField value name)
  let _ ← schemaList value "readSet" 0 512 decodeCanonicalKey
  let _ ← schemaList value "writeSet" 1 64 decodeCanonicalKey
  exactFields (← field value "guard") ["schema", "ownerTotality", "references", "revision", "permission"]
  expect (validUtcMillis (← stringField value "decidedAt")) "replay receipt does not name a real UTC millisecond instant"
  fromJson? value

private def receiptEncoding (receipt : JournalAdapter.Receipt) : Except String DurablePreservation.Bytes := do
  let fields ← (toJson receipt).getObj?
  return utf8Bytes (Json.mkObj ([("_tag", toJson "CanonicalAtomV2EffectReceipt"),
    ("contractVersion", toJson "hswm-canonical-effect-receipt/v2")] ++ fields.toList)).compress

structure CheckedReplayStep (schema : CanonicalStateStructural.Schema) where
  transition : JournalReplay.Record × JournalReplay.Witness
  bootstrapClosed : Bool
  before : List CanonicalStateStructural.AtomView
  readSet : List Key
  writes : List CanonicalStateStructural.AtomView
  grantRequest : DurablePreservation.Request
  checked : CanonicalStateStructural.validateTransitionWrites schema bootstrapClosed before readSet writes = .ok ()

private def replayCommit (schema : CanonicalStateStructural.Schema) (active : JournalReplay.SchemaBinding)
    (before : JournalReplay.Head) (state : JournalAdapter.State) (beforeViews : List CanonicalStateStructural.AtomView)
    (envelopes : BoundObjects) (source : BoundBody) :
    Except String (JournalAdapter.State × JournalReplay.Head × CheckedReplayStep schema) := do
  let value ← StrictJson.parse source.body
  expect (value.compress == source.body) "replay record is not canonical JSON"
  let header ← decodeJournalHead value
  let receiptValue ← field value "receipt"
  let receipt ← replayReceipt receiptValue
  let record : JournalReplay.Record := ⟨header.lineageId,
    journalDescriptor (← decodeCanonicalContent (← field value "predecessor")), header.stateRevision,
    ⟨header.schemaVersion, journalDescriptor header.schemaContent⟩,
    ⟨receipt.transitionId, receipt.schemaVersion, receipt.previousStateRevision, receipt.nextStateRevision,
      receipt.decision, receipt.guard.permission⟩,
    ← stringField value "previousStateSha256", header.resultingStateSha256⟩
  expect (JournalReplay.linkMatches before record) "replay commit does not extend its predecessor"
  let pairs ← schemaList value "writeBindings" 1 64 (replayWrite envelopes)
  let decoded := pairs.map Prod.fst
  let writeViews := pairs.map Prod.snd
  let writes := decoded.map (·.atom)
  let keys := writes.map (·.key)
  expect (decide (JournalAdapter.sortKeys keys = keys)) "replay write bindings are out of order"
  expect (JournalValidation.readSetDecision (state.atoms.map (fun atom => JournalAdapter.keyId atom.key))
    (receipt.readSet.map JournalAdapter.keyId) == .passed) "replay receipt has invalid read set"
  let command := JournalAdapter.receiptCommand receipt writes
  let after := JournalAdapter.candidate state command
  let native := JournalAdapter.native after
  let observed : JournalReplay.Witness := ⟨native, writes.map JournalAdapter.image,
    SHA256.digestUtf8 (← replayGraphBody state), SHA256.digestUtf8 (← replayGraphBody after),
    utf8Bytes receiptValue.compress, ← receiptEncoding (JournalAdapter.makeReceipt command state after),
    journalDescriptor source.descriptor⟩
  expect (JournalDecode.writesMatch decoded) "replay write envelope does not match its binding"
  let some next := JournalReplay.step active before record observed
    | throw "replay commit does not extend its predecessor, receipt, or state commitment"
  let reads ← schemaList receiptValue "readSet" 0 512 decodeCanonicalKey
  let request : DurablePreservation.Request := ⟨receipt.authorizationRef, receipt.schemaVersion,
    record.schema.content.sha256, receipt.scope, writeViews.map (·.owner)⟩
  match checked : CanonicalStateStructural.validateTransitionWrites schema state.bootstrapClosed beforeViews reads writeViews with
  | .error detail => throw detail
  | .ok () => return ⟨after, next, ⟨(record, observed), state.bootstrapClosed, beforeViews, reads, writeViews, request, checked⟩⟩

structure ReplayBoundProjection (expectedSchema expectedHead : String) where
  journalBound : JournalBoundProjection expectedSchema expectedHead
  active : JournalReplay.SchemaBinding
  genesis : JournalReplay.Head
  steps : List (CheckedReplayStep journalBound.schemaBound.schema)
  finalHead : JournalReplay.Head
  finalState : JournalAdapter.State
  replayed : JournalReplay.replay active genesis (steps.map (·.transition)) = some finalHead
  nativeMatches : finalHead.native = JournalAdapter.native finalState
  headMatches : finalHead.descriptor = journalDescriptor journalBound.source.descriptor
  bytesMatch : replayGraphBody finalState = .ok journalBound.schemaBound.raw.graphBody

private def projectWithReplay (expectedSchema expectedHead : String) (input : Json) :
    Except String (ReplayBoundProjection expectedSchema expectedHead) := do
  let journalBound ← projectWithPinnedJournal expectedSchema expectedHead input
  let payload ← field input "journalReplay"
  exactFields payload ["records", "envelopes"]
  let sources ← (← (← field payload "records").getArr?).toList.mapM replayRecordSource
  let genesis :: commits := sources | throw "replay needs a genesis and at least one commit"
  expect (commits.length == journalBound.head.stateRevision) "replay must include every commit through the pinned head"
  let envelopes ← checkObjects (← fromJson? (← field payload "envelopes"))
  let source := journalBound.schemaBound.source
  let active : JournalReplay.SchemaBinding := ⟨journalBound.head.schemaVersion, journalDescriptor source.descriptor⟩
  let (initial, firstHead) ← replayGenesis active source.body genesis
  let mut state := initial
  let mut head := firstHead
  let mut views := []
  let mut steps := []
  for commit in commits do
    let (after, next, step) ← replayCommit journalBound.schemaBound.schema active head state views envelopes commit
    state := after
    head := next
    views := views ++ step.writes
    steps := step :: steps
  let orderedSteps := steps.reverse
  match replayed : JournalReplay.replay active firstHead (orderedSteps.map (·.transition)) with
  | none => throw "completed journal did not replay"
  | some finalHead =>
    if native : finalHead.native = JournalAdapter.native state then
      if digest : finalHead.descriptor = journalDescriptor journalBound.source.descriptor then
        match rendered : replayGraphBody state with
        | .error detail => throw detail
        | .ok body =>
          if bytes : body = journalBound.schemaBound.raw.graphBody then
            return ⟨journalBound, active, firstHead, orderedSteps, finalHead, state, replayed, native, digest,
              rendered.trans (congrArg Except.ok bytes)⟩
          else throw "replay does not reconstruct the exact execution graph"
      else throw "replay does not end at the pinned journal head"
    else throw "replay produced a different final state"

def projectReplayBoundWitness (expectedSchema expectedHead : String) (input : Json) :
    Except String (ReplayBoundProjection expectedSchema expectedHead) := do
  expect ((← stringField input "contract") == replayRawContract) "expected replay-bound raw witness"
  projectWithReplay expectedSchema expectedHead input

def replayRawAccepted (expectedSchema expectedHead : String) (input : Json) : Except String Bool :=
  (projectReplayBoundWitness expectedSchema expectedHead input).map fun projection =>
    let raw := projection.journalBound.schemaBound.raw
    accepted raw.revision raw.program raw.observed

/-- A successful v4 verdict extends genesis by the checked journal replay and
reconstructs the exact graph used to validate the execution. -/
theorem replay_accepted_reconstructs_execution_graph (expectedSchema expectedHead : String) (input : Json)
    (ok : replayRawAccepted expectedSchema expectedHead input = .ok true) :
    ∃ projection, projectReplayBoundWitness expectedSchema expectedHead input = .ok projection ∧
      JournalReplay.Extends projection.genesis projection.finalHead ∧
      projection.finalHead.descriptor = journalDescriptor projection.journalBound.source.descriptor ∧
      replayGraphBody projection.finalState = .ok projection.journalBound.schemaBound.raw.graphBody := by
  unfold replayRawAccepted at ok
  cases projected : projectReplayBoundWitness expectedSchema expectedHead input with
  | error detail => simp [projected, Except.map] at ok
  | ok projection =>
    exact ⟨projection, rfl, JournalReplay.finite_replay_extends projection.replayed,
      projection.headMatches, projection.bytesMatch⟩

/-- A raw replay acceptance includes the write guards from the actual
prefix, read set, and writes decoded at each step. -/
theorem replay_accepted_checks_each_transition (expectedSchema expectedHead : String) (input : Json)
    (ok : replayRawAccepted expectedSchema expectedHead input = .ok true) :
    ∃ projection, projectReplayBoundWitness expectedSchema expectedHead input = .ok projection ∧
      ∀ step ∈ projection.steps, CanonicalStateStructural.validateTransitionWrites
        projection.journalBound.schemaBound.schema step.bootstrapClosed step.before step.readSet step.writes = .ok () := by
  obtain ⟨projection, projected, _, _, _⟩ := replay_accepted_reconstructs_execution_graph expectedSchema expectedHead input ok
  exact ⟨projection, projected, fun step _ => step.checked⟩

structure ReplayGrantRow where
  recordSha256 : String
  grants : List DurablePreservation.Grant

structure ReplayGrantEvidence where
  schemaContentSha256 : String
  journalLineageId : String
  headSha256 : String
  transitions : List ReplayGrantRow

private def checkedDigestField (value : Json) (name : String) : Except String String := do
  let digest ← stringField value name
  expect (canonicalSha digest) ("invalid SHA-256 field: " ++ name)
  return digest

private def readReferenceGrant (active : JournalReplay.SchemaBinding) (value : Json) :
    Except String DurablePreservation.Grant := do
  let fields := ["authorizationRef", "schemaVersion", "schemaContentSha256", "scopes"]
  let owners ← match field value "allowedWriteOwners" with
    | .error _ => do
      exactFields value fields
      pure none
    | .ok _ => do
      exactFields value ("allowedWriteOwners" :: fields)
      let names ← schemaList value "allowedWriteOwners" 1 128 schemaIdentifier
      let _ ← checkUnique names "duplicate grant write owner"
      pure (some names)
  let reference ← identifierField value "authorizationRef"
  let version ← identifierField value "schemaVersion"
  let content ← checkedDigestField value "schemaContentSha256"
  expect (version == active.schemaVersion && content == active.content.sha256)
    "reference grant names a different active schema"
  let scopes ← schemaList value "scopes" 1 128 schemaIdentifier
  let _ ← checkUnique scopes "duplicate reference grant scope"
  return ⟨reference, version, content, scopes, owners⟩

private def readGrantRow (active : JournalReplay.SchemaBinding) (value : Json) : Except String ReplayGrantRow := do
  exactFields value ["recordSha256", "grants"]
  let recordSha256 ← checkedDigestField value "recordSha256"
  let grants ← schemaList value "grants" 0 256 (readReferenceGrant active)
  let _ ← checkUnique (grants.map (·.authorizationRef)) "duplicate authorization reference in one grant configuration"
  return ⟨recordSha256, grants⟩

def readReplayGrantEvidence (active : JournalReplay.SchemaBinding) (body : String) : Except String ReplayGrantEvidence := do
  let value ← StrictJson.parse body
  exactFields value ["contract", "schemaContentSha256", "journalLineageId", "headSha256", "transitions"]
  expect ((← stringField value "contract") == "hswm-composed-reference-grant-evidence/v1")
    "invalid reference grant evidence contract"
  let transitions ← (← (← field value "transitions").getArr?).toList.mapM (readGrantRow active)
  return ⟨← checkedDigestField value "schemaContentSha256", ← identifierField value "journalLineageId",
    ← checkedDigestField value "headSha256", transitions⟩

def replayGrantsAllow (replay : ReplayBoundProjection schemaPin headPin) (evidence : ReplayGrantEvidence) : Bool :=
  replay.steps.length == evidence.transitions.length &&
    (replay.steps.zip evidence.transitions).all (fun (step, row) =>
      step.transition.2.recordDescriptor.sha256 == row.recordSha256 &&
      decide (DurablePreservation.referenceGrantDecision replay.active.content.sha256 row.grants step.grantRequest = .allowed))

structure GrantBoundProjection (expectedSchema expectedHead expectedEvidence : String) where
  replay : ReplayBoundProjection expectedSchema expectedHead
  body : String
  evidence : ReplayGrantEvidence
  pinned : SHA256.digestUtf8 body = expectedEvidence
  parsed : readReplayGrantEvidence replay.active body = .ok evidence
  allowed : replayGrantsAllow replay evidence = true

private def projectWithPinnedGrants (expectedSchema expectedHead expectedEvidence : String) (input : Json) :
    Except String (GrantBoundProjection expectedSchema expectedHead expectedEvidence) := do
  expect (canonicalSha expectedEvidence) "invalid trusted grant evidence SHA-256"
  let body ← stringField input "grantEvidence"
  if pinned : SHA256.digestUtf8 body = expectedEvidence then
    let replay ← projectWithReplay expectedSchema expectedHead input
    match parsed : readReplayGrantEvidence replay.active body with
    | .error detail => throw detail
    | .ok evidence =>
      expect (evidence.schemaContentSha256 == expectedSchema && evidence.headSha256 == expectedHead &&
        evidence.journalLineageId == replay.finalHead.journalLineageId)
        "grant evidence names a different schema, journal lineage, or head"
      if allowed : replayGrantsAllow replay evidence = true then
        return ⟨replay, body, evidence, pinned, parsed, allowed⟩
      else throw "grant evidence does not authorize each exact replay commit"
  else throw "grant evidence differs from the trusted SHA-256"

def projectGrantBoundWitness (expectedSchema expectedHead expectedEvidence : String) (input : Json) :
    Except String (GrantBoundProjection expectedSchema expectedHead expectedEvidence) := do
  expect ((← stringField input "contract") == grantRawContract) "expected grant-bound raw witness"
  projectWithPinnedGrants expectedSchema expectedHead expectedEvidence input

def grantRawAccepted (expectedSchema expectedHead expectedEvidence : String) (input : Json) : Except String Bool :=
  (projectGrantBoundWitness expectedSchema expectedHead expectedEvidence input).map fun projection =>
    let raw := projection.replay.journalBound.schemaBound.raw
    accepted raw.revision raw.program raw.observed

/-- The independently pinned grant evidence covers every replayed commit.
Each row matches the exact record and one grant covers its complete write. -/
theorem grant_accepted_binds_each_commit (expectedSchema expectedHead expectedEvidence : String) (input : Json)
    (ok : grantRawAccepted expectedSchema expectedHead expectedEvidence input = .ok true) :
    ∃ p, projectGrantBoundWitness expectedSchema expectedHead expectedEvidence input = .ok p ∧
      SHA256.digestUtf8 p.body = expectedEvidence ∧
      p.replay.steps.length = p.evidence.transitions.length ∧
      ∀ pair ∈ p.replay.steps.zip p.evidence.transitions,
        pair.1.transition.2.recordDescriptor.sha256 = pair.2.recordSha256 ∧
        ∃ grant ∈ pair.2.grants,
          grant.authorizationRef = pair.1.grantRequest.authorizationRef ∧
          grant.schemaVersion = pair.1.grantRequest.schemaVersion ∧
          grant.schemaContentSha256 = p.replay.active.content.sha256 ∧
          pair.1.grantRequest.scope ∈ grant.scopes ∧
          DurablePreservation.permitsWriteOwners grant pair.1.grantRequest = true := by
  unfold grantRawAccepted at ok
  cases projected : projectGrantBoundWitness expectedSchema expectedHead expectedEvidence input with
  | error detail => simp [projected, Except.map] at ok
  | ok p =>
    have checked := p.allowed
    simp only [replayGrantsAllow, Bool.and_eq_true] at checked
    refine ⟨p, rfl, p.pinned, beq_iff_eq.mp checked.1, ?_⟩
    intro pair member
    have row := List.all_eq_true.mp checked.2 pair member
    simp only [Bool.and_eq_true] at row
    exact ⟨beq_iff_eq.mp row.1, DurablePreservation.allowed_has_matching_grant (of_decide_eq_true row.2)⟩

private def scopeAncestor (graph : Graph) (value : Json) : Except String Binding := do
  exactFields value ["key", "owner", "content"]
  let key ← decodeCanonicalKey (← field value "key")
  let owner ← identifierField value "owner"
  let content ← decodeCanonicalContent (← field value "content")
  let original ← exactAtom graph key
  expect (original.responsibilityOwner == owner && decide (original.content = content))
    "transport scope ancestor differs from the pinned graph"
  return ⟨key, owner, content.sha256⟩

private def leafKernelId (graph : Graph) (dispatch : Dispatch) : Except String String := do
  let some program := dispatch.ancestry.getLast? | throw "missing leaf program in dispatch ancestry"
  let some role := dispatch.path.getLast? | throw "missing final step role in dispatch path"
  let source ← exactAtom graph program.key
  let payload ← StrictJson.parse (← bodyFor graph source.content)
  let steps ← (← field payload "steps").getArr?
  let step ← exactlyOne (steps.toList.filter fun item => (stringField item "role").toOption == some role)
    "missing or duplicate leaf step for transport"
  identifierField step "kernelId"

private def checkDispatchScope (graph : Graph) (kernels : Json) (value : Json) (posted : BoundDispatch graph) :
    Except String (List (String × List String × Nat)) := do
  exactFields value ["path", "ancestry", "owners", "target", "frameSha256", "kernelId", "kernelSha256",
    "requestedOutputTokens"]
  let path : List String ← fromJson? (← field value "path")
  let ancestry ← schemaList value "ancestry" 1 5 (scopeAncestor graph)
  let owners : List String ← fromJson? (← field value "owners")
  let target ← decodeCanonicalKey (← field value "target")
  let frameSha ← checkedDigestField value "frameSha256"
  let dispatch := posted.dispatch
  let expectedOwners := ((dispatch.ancestry.map (·.owner)) ++
    [dispatch.frame.relationOwner] ++ dispatch.frame.roles.map (·.owner)).eraseDups
  expect (decide (path = dispatch.path ∧ ancestry = dispatch.ancestry ∧ owners = expectedOwners ∧
    target = dispatch.frame.relationKey ∧ frameSha = posted.frame.native.sha256))
    "transport scope differs from the exact dispatched leaf"
  let kernelId ← identifierField value "kernelId"
  expect (kernelId == (← leafKernelId graph dispatch)) "transport kernel differs from the pinned leaf program"
  let kernelBody ← stringField kernels kernelId
  expect (SHA256.digestUtf8 kernelBody == (← checkedDigestField value "kernelSha256"))
    "transport kernel differs from the approved scope"
  let kernel ← StrictJson.parse kernelBody
  let baseUrl ← boundedTextField kernel "base_url"
  let model ← boundedTextField kernel "model"
  let requested ← safeNatural (← field value "requestedOutputTokens")
  let maximum ← safeNatural (← field kernel "max_tokens")
  let apiKeyEnvironment ← match field kernel "api_key_env" with
    | .ok fieldValue => Json.str <$> fieldValue.getStr?
    | .error _ => pure Json.null
  let fingerprint := "{\"baseUrl\":" ++ (toJson baseUrl).compress ++ ",\"model\":" ++ (toJson model).compress ++
    ",\"apiKeyEnvironment\":" ++ apiKeyEnvironment.compress ++ ",\"maxTokens\":" ++ toString maximum ++ "}"
  let trace ← StrictJson.parse posted.storedTraceBody
  let wire ← StrictJson.parse posted.postedBody
  expect (requested > 0 && requested == maximum &&
    requested == (← safeNatural (← field wire "max_tokens")) && model == (← stringField wire "model") &&
    SHA256.digestUtf8 fingerprint == (← checkedDigestField trace "backendConfigurationSha256"))
    "transport model, output budget, or backend differs from the approved kernel"
  return owners.map fun owner => (owner, path, requested)

private def decodeTransportGrant (value : Json) : Except String (String × List String × Nat) := do
  exactFields value ["owner", "path", "maximumOutputTokens"]
  return (← identifierField value "owner", ← fromJson? (← field value "path"),
    ← safeNatural (← field value "maximumOutputTokens"))

private def checkTransportScope (raw : RawProjection) (evidence : Json) : Except String Unit := do
  let scopeBody ← stringField evidence "scopeBody"
  let scope ← StrictJson.parse scopeBody
  exactFields scope ["contract", "root", "stateRevision", "leaves"]
  expect ((← stringField scope "contract") == "hswm-composed-program-scope/v1" &&
    (← safeNatural (← field scope "stateRevision")) == raw.revision) "transport scope has a different graph revision"
  let approval ← field evidence "authorization"
  exactFields approval ["scopeSha256", "grants"]
  expect (SHA256.digestUtf8 scopeBody == (← checkedDigestField approval "scopeSha256"))
    "transport scope differs from the host authorization"
  let root ← scopeAncestor raw.graph (← field scope "root")
  expect (raw.transports.all (fun item => item.dispatch.ancestry.head? == some root))
    "transport scope root differs from executed root"
  let leaves := (← (← field scope "leaves").getArr?).toList
  expect (leaves.length == raw.transports.length) "transport scope does not cover every dispatched leaf"
  let kernels ← field evidence "kernels"
  let required ← (leaves.zip raw.transports).mapM (fun (leaf, transport) => checkDispatchScope raw.graph kernels leaf transport)
  let grants ← (← (← field approval "grants").getArr?).toList.mapM decodeTransportGrant
  let needed := required.flatten
  let _ ← checkUnique (grants.map (fun (owner, path, _) => (owner, path))) "duplicate transport owner and path grant"
  expect (grants.length == needed.length && needed.all (fun (owner, path, tokens) =>
    grants.any (fun (allowed, approvedPath, maximum) => allowed == owner &&
      decide (approvedPath = path) && maximum >= tokens))) "transport scope lacks an owner, path, or output grant"

def capturedResponseContent (wire : String) : Except String String := do
  let payload ← StrictJson.parse wire
  let choices ← (← field payload "choices").getArr?
  let some choice := choices[0]? | throw "captured response has no first choice"
  stringField (← field choice "message") "content"

structure CheckedTransportResult where
  path : List String
  traceSha256 : String
  prediction : String
  predictionSha256 : String
  captured : String
  responseWireSha256 : String
  response : BoundBody
  wireDigest : SHA256.digestUtf8 captured = responseWireSha256
  extracted : capturedResponseContent captured = .ok response.body

private def checkTransportResult (posted : BoundDispatch graph) (evidence body : Json) :
    Except String CheckedTransportResult := do
  exactFields evidence ["path", "executionId", "wireRequestSha256", "wireResponseSha256", "traceSha256"]
  exactFields body ["received", "storedResponse"]
  let path : List String ← fromJson? (← field evidence "path")
  let traceSha256 ← checkedDigestField evidence "traceSha256"
  expect (decide (path = posted.dispatch.path) &&
    (← stringField evidence "executionId") == posted.frame.native.executionId &&
    SHA256.digestUtf8 posted.postedBody == (← checkedDigestField evidence "wireRequestSha256") &&
    SHA256.digestUtf8 posted.storedTraceBody == traceSha256) "transport evidence names a different exact execution or trace"
  let captured ← stringField body "received"
  let wireSha ← checkedDigestField evidence "wireResponseSha256"
  if wireDigest : SHA256.digestUtf8 captured = wireSha then
    match extracted : capturedResponseContent captured with
    | .error detail => throw detail
    | .ok content =>
      expect (content == (← stringField body "storedResponse")) "captured response differs from stored response bytes"
      let trace ← StrictJson.parse posted.storedTraceBody
      let descriptor ← decodeCanonicalContent (← field trace "response")
      expect (descriptor.mediaType == "application/vnd.hswm.llm-semantic-response-v1+json")
        "trace response descriptor has the wrong media type"
      if bodyBound : descriptor.binds content = true then
        let bound : BoundBody := ⟨descriptor, content, bodyBound⟩
        let response ← StrictJson.parse bound.body
        exactFields response ["prediction", "uncertainty"]
        let prediction ← boundedTextField response "prediction"
        let uncertainty ← boundedTextField response "uncertainty"
        let predictionSha256 := SHA256.digestUtf8 prediction
        expect (prediction == (← stringField trace "prediction") &&
          uncertainty == (← stringField trace "uncertainty") &&
          predictionSha256 == (← checkedDigestField trace "predictionSha256"))
          "captured prediction differs from the exact trace"
        return ⟨path, traceSha256, prediction, predictionSha256, captured, wireSha, bound, wireDigest, extracted⟩
      else throw "response bytes differ from the trace response descriptor"
  else throw "captured response differs from the independently pinned wire digest"

structure NodeOutcomeComparison where
  path : List String
  traceSha256 : String
  sourceSha256 : String
  outcomeSha256 : String
  prediction : String
  observed : String

def NodeOutcomeComparison.agrees (comparison : NodeOutcomeComparison) : Bool :=
  comparison.prediction == comparison.observed

private def verifyNodeOutcome (raw : RawProjection) (results : List CheckedTransportResult) (claim source : Json) :
    Except String NodeOutcomeComparison := do
  exactFields claim ["path", "sourceSha256", "exitCode", "outcomeSha256"]
  exactFields source ["descriptor", "body"]
  let path : List String ← fromJson? (← field claim "path")
  let target ← exactlyOne ((raw.transports.zip results).filter fun pair => decide (pair.2.path = path))
    "independent outcome names an absent or ambiguous dispatch"
  let sourceSha ← checkedDigestField claim "sourceSha256"
  expect (target.1.dispatch.frame.roles.any fun role => role.role == "evidence" && role.contentSha256 == sourceSha)
    "independent outcome source is outside the executed evidence role"
  let code ← safeNatural (← field claim "exitCode")
  expect (code == 0 || code == 1) "independent Node check did not return a syntax verdict"
  let expected := if code == 0 then "valid" else "invalid"
  let descriptor ← decodeCanonicalContent (← field source "descriptor")
  expect (descriptor.mediaType == "application/vnd.hswm.llm-semantic-outcome-v1+json" &&
    descriptor.sha256 == (← checkedDigestField claim "outcomeSha256")) "outcome differs from the pinned observation descriptor"
  let body ← checkBoundBody descriptor (← stringField source "body") "outcome bytes differ from their descriptor"
  let outcome ← StrictJson.parse body.body
  exactFields outcome ["contract", "traceSha256", "predictionSha256", "observed", "source", "status"]
  expect ((← stringField outcome "contract") == "hswm-llm-semantic-outcome/v1" &&
    (← checkedDigestField outcome "traceSha256") == target.2.traceSha256 &&
    (← checkedDigestField outcome "predictionSha256") == target.2.predictionSha256 &&
    (← stringField outcome "source") == "node:--check:sha256:" ++ sourceSha &&
    (← stringField outcome "status") == priorStatus && (← stringField outcome "observed") == expected)
    "stored outcome differs from the independent Node result or exact trace"
  return ⟨path, target.2.traceSha256, sourceSha, descriptor.sha256, target.2.prediction, expected⟩

structure TransportBoundProjection (schema head grants evidence : String) where
  granted : GrantBoundProjection schema head grants
  body : String
  pinned : SHA256.digestUtf8 body = evidence
  responses : List CheckedTransportResult
  evidenceValue : Json
  observation : Json
  outcomeSource : Json
  nodeComparison : NodeOutcomeComparison
  scopeChecked : checkTransportScope granted.replay.journalBound.schemaBound.raw evidenceValue = .ok ()
  outcomeChecked : verifyNodeOutcome granted.replay.journalBound.schemaBound.raw responses observation outcomeSource = .ok nodeComparison

def projectTransportBoundWitness (schema head grants digest : String) (input : Json) :
    Except String (TransportBoundProjection schema head grants digest) := do
  expect ((← stringField input "contract") == transportRawContract) "expected transport-bound raw witness"
  expect (canonicalSha digest) "invalid trusted transport evidence SHA-256"
  let body ← stringField input "transportEvidence"
  if pinned : SHA256.digestUtf8 body = digest then
    let evidence ← StrictJson.parse body
    exactFields evidence ["contract", "headSha256", "grantEvidenceSha256", "scopeBody",
      "authorization", "kernels", "leaves", "nodeObservation"]
    expect ((← stringField evidence "contract") == "hswm-composed-transport-evidence/v1" &&
      (← checkedDigestField evidence "headSha256") == head &&
      (← checkedDigestField evidence "grantEvidenceSha256") == grants) "transport evidence is from a different pinned execution"
    let result ← projectWithPinnedGrants schema head grants input
    let raw := result.replay.journalBound.schemaBound.raw
    match scopeChecked : checkTransportScope raw evidence with
    | .error detail => throw detail
    | .ok () =>
      let leaves := (← (← field evidence "leaves").getArr?).toList
      let bodies := (← (← field input "transportResponses").getArr?).toList
      expect (leaves.length == raw.transports.length && bodies.length == raw.transports.length)
        "transport evidence does not cover every response"
      let responses ← ((raw.transports.zip leaves).zip bodies).mapM (fun ((posted, leaf), captured) =>
        checkTransportResult posted leaf captured)
      let _ ← checkUnique (responses.map (·.traceSha256)) "transport evidence repeats a trace digest"
      let observation ← field evidence "nodeObservation"
      let outcomeSource ← field input "observedOutcome"
      match outcomeChecked : verifyNodeOutcome raw responses observation outcomeSource with
      | .error detail => throw detail
      | .ok comparison => return ⟨result, body, pinned, responses, evidence, observation, outcomeSource, comparison,
        scopeChecked, outcomeChecked⟩
  else throw "transport evidence differs from the trusted SHA-256"

def transportRawAccepted (schema head grants evidence : String) (input : Json) : Except String Bool :=
  (projectTransportBoundWitness schema head grants evidence input).map fun projection =>
    let raw := projection.granted.replay.journalBound.schemaBound.raw
    accepted raw.revision raw.program raw.observed

/-- Accepted captures bind the host scope, the extracted response payloads,
and the independent observation checked against the same execution. -/
theorem transport_accepted_binds_captured_responses (schema head grants evidence : String) (input : Json)
    (ok : transportRawAccepted schema head grants evidence input = .ok true) :
    ∃ projection, projectTransportBoundWitness schema head grants evidence input = .ok projection ∧
      SHA256.digestUtf8 projection.body = evidence ∧
      checkTransportScope projection.granted.replay.journalBound.schemaBound.raw projection.evidenceValue = .ok () ∧
      verifyNodeOutcome projection.granted.replay.journalBound.schemaBound.raw
        projection.responses projection.observation projection.outcomeSource = .ok projection.nodeComparison ∧
      (∀ response ∈ projection.responses,
        SHA256.digestUtf8 response.captured = response.responseWireSha256 ∧
        capturedResponseContent response.captured = .ok response.response.body ∧
        response.response.descriptor.binds response.response.body = true) := by
  unfold transportRawAccepted at ok
  cases projected : projectTransportBoundWitness schema head grants evidence input with
  | error detail => simp [projected, Except.map] at ok
  | ok projection =>
    exact ⟨projection, rfl, projection.pinned, projection.scopeChecked, projection.outcomeChecked,
      fun response _ => ⟨response.wireDigest, response.extracted, response.response.bound⟩⟩

def rawAccepted (input : Json) : Except String Bool :=
  (projectRawWitness input).map fun projection => accepted projection.revision projection.program projection.observed

/-- Acceptance of a serialized witness yields an exact occurrence trace from
the decoded graph, with the same revision and ordered exception lists. -/
theorem raw_accepted_refines_occurrences (input : Json) (ok : rawAccepted input = .ok true) :
    ∃ projection, projectRawWitness input = .ok projection ∧
      projection.observed = expected projection.revision projection.program := by
  unfold rawAccepted at ok
  cases h : projectRawWitness input with
  | error detail => simp [h, Except.map] at ok
  | ok projection =>
    refine ⟨projection, rfl, (accepted_iff _ _ _).mp ?_⟩
    simpa [h, Except.map] using ok

/-- An accepted raw witness binds every projected UTF-8 graph object and
posted/stored request to the length and SHA-256 in its descriptor. -/
theorem raw_accepted_binds_exact_content (input : Json) (ok : rawAccepted input = .ok true) :
    ∃ projection, projectRawWitness input = .ok projection ∧
      (∀ object ∈ projection.objects.values,
        object.body.utf8ByteSize = object.descriptor.byteLength ∧
          SHA256.digestUtf8 object.body = object.descriptor.sha256) ∧
      (∀ posted ∈ projection.transports,
        posted.requestBody.body.utf8ByteSize = posted.requestBody.descriptor.byteLength ∧
          SHA256.digestUtf8 posted.requestBody.body = posted.requestBody.descriptor.sha256) := by
  obtain ⟨projection, projected, _⟩ := raw_accepted_refines_occurrences input ok
  exact ⟨projection, projected,
    fun object member => (Content.binds_iff _ _).mp (projection.objects.bound object member),
    fun posted _ => (Content.binds_iff _ _).mp posted.requestBody.bound⟩

/-- Each accepted dispatch carries the digest of the frame preimage parsed
from its own exact request body. -/
theorem raw_accepted_binds_native_frame (input : Json) (ok : rawAccepted input = .ok true) :
    ∃ projection, projectRawWitness input = .ok projection ∧
      ∀ posted ∈ projection.transports,
        readNativeFrame posted.requestBody.body = .ok posted.frame.native ∧
        SHA256.digestUtf8 (posted.frame.native.preimage posted.requestBody.body) = posted.frame.native.sha256 := by
  obtain ⟨projection, projected, _⟩ := raw_accepted_refines_occurrences input ok
  exact ⟨projection, projected, fun posted _ => ⟨posted.frame.parsed, posted.frame.digest⟩⟩

/-- Every accepted dispatch reads the prior evidence from the exact relation key
in the projected graph and agrees with its reconstructed frame payload. -/
theorem raw_accepted_binds_prior_evidence (input : Json) (ok : rawAccepted input = .ok true) :
    ∃ projection, projectRawWitness input = .ok projection ∧
      ∀ posted ∈ projection.transports, ∃ expected,
        relationEvidenceFor projection.graph posted.dispatch.frame.relationKey = .ok expected ∧
        posted.frame.native.priorEvidence.compress = expected.prior.compress := by
  obtain ⟨projection, projected, _⟩ := raw_accepted_refines_occurrences input ok
  exact ⟨projection, projected, fun posted _ =>
    ⟨posted.priorEvidence.expected, posted.priorEvidence.replayed, posted.priorEvidence.samePayload⟩⟩

/-- Raw acceptance establishes the key uniqueness used by the native
selection model for the graph that was actually decoded. -/
theorem raw_accepted_refines_graph_selection (input : Json) (ok : rawAccepted input = .ok true) :
    ∃ projection, projectRawWitness input = .ok projection ∧
      (∀ key atom, currentAtom projection.graph key = .ok atom ↔
        nativeCurrentAtom projection.graph.atoms key.atomUid = some atom ∧ atom.key = key) ∧
      (∀ atom, (expectedRoles projection.graph atom).toOption = nativeOrderedRoles projection.graph atom) := by
  obtain ⟨projection, projected, _⟩ := raw_accepted_refines_occurrences input ok
  exact ⟨projection, projected,
    fun key atom => current_atom_agrees_with_native projection.graph key atom projection.keysUnique,
    fun atom => ordered_roles_agree_with_native projection.graph atom projection.keysUnique⟩

def contract := "hswm-composed-semantic-execution-witness/v1"

private def renderRawVerdict (version : String) (projection : RawProjection) : Json :=
  Json.mkObj [("contract", toJson version),
    ("accepted", toJson (accepted projection.revision projection.program projection.observed)),
    ("planned", toJson (expected projection.revision projection.program).length),
    ("observed", toJson projection.observed.length)]

private def renderTransportVerdict (version : String) (projection : TransportBoundProjection schema head grants evidence) : Json :=
  let raw := projection.granted.replay.journalBound.schemaBound.raw
  let comparison := projection.nodeComparison
  Json.mkObj [
    ("contract", toJson version),
    ("accepted", toJson (accepted raw.revision raw.program raw.observed)),
    ("planned", toJson (expected raw.revision raw.program).length),
    ("observed", toJson raw.observed.length),
    ("nodeComparison", Json.mkObj [("path", toJson comparison.path), ("traceSha256", toJson comparison.traceSha256),
      ("sourceSha256", toJson comparison.sourceSha256), ("outcomeSha256", toJson comparison.outcomeSha256),
      ("prediction", toJson comparison.prediction), ("observed", toJson comparison.observed),
      ("agrees", toJson comparison.agrees)])
  ]

private def inspect (text : String) (expectedSchema expectedHead : Option String) (requireReplay : Bool)
    (grantEvidenceSha256 transportEvidenceSha256 : Option String) :
    Except String Json := do
  let input ← StrictJson.parse text
  let version ← stringField input "contract"
  if let some head := expectedHead then
    let some schema := expectedSchema | throw "journal-bound raw witness requires --schema-sha256"
    if let some evidence := grantEvidenceSha256 then
      if let some transport := transportEvidenceSha256 then
        return renderTransportVerdict version (← projectTransportBoundWitness schema head evidence transport input)
      if version == transportRawContract then throw "transport-bound raw witness requires --transport-evidence-sha256"
      return renderRawVerdict version (← projectGrantBoundWitness schema head evidence input).replay.journalBound.schemaBound.raw
    if version == transportRawContract then throw "transport-bound raw witness requires --grant-evidence-sha256"
    if version == grantRawContract then throw "grant-bound raw witness requires --grant-evidence-sha256"
    if requireReplay then
      return renderRawVerdict version (← projectReplayBoundWitness schema head input).journalBound.schemaBound.raw
    if version == replayRawContract then throw "replay-bound raw witness requires --require-replay"
    return renderRawVerdict version (← projectJournalBoundWitness schema head input).schemaBound.raw
  if version == journalRawContract || version == replayRawContract || version == grantRawContract || version == transportRawContract then
    throw "journal-bound raw witness requires --schema-sha256 and --journal-head-sha256"
  if let some digest := expectedSchema then
    let projection ← projectSchemaBoundWitness digest input
    return renderRawVerdict version projection.raw
  if version == schemaRawContract then throw "schema-bound raw witness requires --schema-sha256"
  if version == rawContract then
    return renderRawVerdict version (← projectRawWitness input)
  if version != contract then throw "invalid witness contract"
  let revision ← (← field input "stateRevision").getNat?
  let program ← decodeProgram 5 (← field input "program")
  let observed : List Dispatch ← fromJson? (← field input "observed")
  let planned := expected revision program
  if planned.isEmpty || planned.length > 16 then throw "program step count is outside runtime bounds"
  return Json.mkObj [("contract", toJson contract), ("accepted", toJson (accepted revision program observed)),
    ("planned", toJson planned.length), ("observed", toJson observed.length)]

end HSWM.ComposedSemanticExecution

def main (args : List String) : IO UInt32 := do
  let (expectedSchema, expectedHead, requireReplay, grantEvidence, transportEvidence) ← match args with
    | [] => pure (none, none, false, none, none)
    | ["--schema-sha256", schema] => pure (some schema, none, false, none, none)
    | ["--schema-sha256", schema, "--journal-head-sha256", head] => pure (some schema, some head, false, none, none)
    | ["--schema-sha256", schema, "--journal-head-sha256", head, "--require-replay"] =>
      pure (some schema, some head, true, none, none)
    | ["--schema-sha256", schema, "--journal-head-sha256", head, "--require-replay", "--grant-evidence-sha256", evidence] =>
      pure (some schema, some head, true, some evidence, none)
    | ["--schema-sha256", schema, "--journal-head-sha256", head, "--require-replay", "--grant-evidence-sha256", evidence,
        "--transport-evidence-sha256", transport] =>
      pure (some schema, some head, true, some evidence, some transport)
    | _ =>
      IO.eprintln "usage: HSWMComposedSemanticExecution [--schema-sha256 SHA256 [--journal-head-sha256 SHA256 [--require-replay [--grant-evidence-sha256 SHA256 [--transport-evidence-sha256 SHA256]]]]]"
      return 2
  let input ← IO.getStdin >>= (·.readToEnd)
  match HSWM.ComposedSemanticExecution.inspect input expectedSchema expectedHead requireReplay grantEvidence transportEvidence with
  | .ok result =>
    (← IO.getStdout).putStrLn result.compress
    return 0
  | .error error =>
    IO.eprintln error
    return 2
