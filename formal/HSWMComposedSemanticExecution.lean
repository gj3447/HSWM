import Lean.Data.Json
import HSWMSemanticLifecycleRefinement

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

deriving instance FromJson for Key, OrderedRole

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
Native content readback supplies the exact bytes for each supplied descriptor. -/

structure Content where
  mediaType : String
  sha256 : String
  byteLength : Nat
deriving DecidableEq, FromJson

structure Reference where
  referenceType : String
  role : String
  target : Key
deriving FromJson

structure Atom where
  key : Key
  kind : String
  responsibilityOwner : String
  content : Content
  references : List Reference
deriving FromJson

structure ObjectBody where
  descriptor : Content
  body : String
deriving FromJson

structure Graph where
  revision : Nat
  atoms : List Atom
  objects : List ObjectBody

private def stringField (value : Json) (name : String) : Except String String :=
  field value name >>= Json.getStr?

private def expect (condition : Bool) (detail : String) : Except String Unit :=
  if condition then .ok () else .error detail

private def exactlyOne (values : List α) (detail : String) : Except String α :=
  match values with
  | [value] => .ok value
  | _ => .error detail

private def exactAtom (graph : Graph) (key : Key) : Except String Atom :=
  exactlyOne (graph.atoms.filter fun atom => decide (atom.key = key)) "missing or duplicate exact graph key"

private def currentAtom (graph : Graph) (key : Key) : Except String Atom := do
  let atom ← exactAtom graph key
  expect (graph.atoms.all fun other => other.key.atomUid != key.atomUid ||
    (other.key.schemaVersion == key.schemaVersion && other.key.lineageId == key.lineageId &&
      other.key.revisionId <= key.revisionId)) "stale or ambiguous current graph key"
  return atom

private def bodyFor (graph : Graph) (content : Content) : Except String String := do
  let object ← exactlyOne (graph.objects.filter fun object => decide (object.descriptor = content))
    "graph object is missing or duplicated"
  expect (object.body.utf8ByteSize == content.byteLength) "graph object byte length differs from descriptor"
  return object.body

private def ordinaryReferences (atom : Atom) : List Reference :=
  atom.references.filter fun reference => reference.referenceType != "hswm:reference:supersedes"

private def expectedRoles (graph : Graph) (atom : Atom) : Except String (List OrderedRole) :=
  (ordinaryReferences atom).mapM fun ref => do
    let target ← exactAtom graph ref.target
    return ⟨ref.referenceType, ref.role, target.key, target.responsibilityOwner, target.content.sha256⟩

private def expectedFrame (graph : Graph) (key : Key) (event : String) : Except String LeafFrame := do
  let atom ← currentAtom graph key
  expect (atom.kind == "semantic_relation" && atom.content.mediaType ==
    "application/vnd.hswm.llm-semantic-relation-v1+json") "invalid relation target"
  let semantic ← Json.parse (← bodyFor graph atom.content)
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
    let payload ← Json.parse (← bodyFor graph atom.content)
    let version ← stringField payload "contract"
    let references := ordinaryReferences atom
    if version == "hswm-semantic-program/v1" then
      expect (atom.content.mediaType == "application/vnd.hswm.semantic-program-v1+json") "wrong leaf media type"
      let steps := (← (← field payload "steps").getArr?).toList
      expect (!steps.isEmpty && steps.length <= 16 && steps.length == references.length) "wrong leaf reference count"
      let decoded ← (steps.zip references).mapM fun (step, ref) => do
        let role ← stringField step "role"
        let event ← stringField step "event"
        let opcode ← stringField step "opcode"
        expect (ref.referenceType == "hswm:semantic-program:target" && ref.role == role &&
          opcode == "LLM_SEMANTIC_PREDICT_V1" && !event.isEmpty) "wrong ordered leaf role or opcode"
        return Step.mk role (← expectedFrame graph ref.target event)
      expect (decide ((decoded.map (·.role)).Nodup)) "duplicate leaf role"
      return .leaf binding decoded
    else if version == "hswm-composed-semantic-program/v1" then
      expect (atom.content.mediaType == "application/vnd.hswm.composed-semantic-program-v1+json") "wrong composition media type"
      let roles : List String ← fromJson? (← field payload "members")
      let memberRefs := references.take roles.length
      expect (!roles.isEmpty && roles.length <= 16 && memberRefs.length == roles.length &&
        decide roles.Nodup) "wrong member count or duplicate member role"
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
    let decoded ← Json.parse event
    let stepEvent ← stringField decoded "stepEvent"
    let expected := Json.mkObj [("contract", toJson "hswm-composed-episode-event/v1"),
      ("stepEvent", toJson stepEvent), ("inputEvent", toJson input)]
    expect (decoded.compress == expected.compress) "posted episode event differs from its supplied input"
    return stepEvent

private def decodePosted (graph : Graph) (inputEvent : Option String) (observation : Json) : Except String Dispatch := do
  let transport ← Json.parse (← stringField observation "posted")
  let messages := (← (← field transport "messages").getArr?).toList
  let message ← exactlyOne messages "expected a single posted message"
  expect ((← stringField message "role") == "user") "posted message role differs"
  let body ← stringField message "content"
  expect (body == (← stringField observation "storedRequest")) "posted content differs from the stored native request bytes"
  let storedTrace ← Json.parse (← stringField observation "storedTrace")
  let request ← Json.parse body
  expect ((← stringField request "contract") == "hswm-llm-semantic-predict/v1" &&
    (← stringField storedTrace "contract") == "hswm-llm-semantic-trace/v1") "wrong native prediction or trace contract"
  let descriptor : Content ← fromJson? (← field storedTrace "request")
  expect (descriptor.byteLength == body.utf8ByteSize && descriptor.mediaType ==
    "application/vnd.hswm.llm-semantic-request-v1+json") "trace does not name a bounded prediction request"
  let frame ← field request "frame"
  let event ← stringField frame "event"
  let revision ← (← field frame "stateRevision").getNat?
  let relation ← field frame "relation"
  let key : Key ← fromJson? (← field relation "key")
  let traceKey : Key ← fromJson? (← field storedTrace "relationKey")
  let execution ← stringField request "executionId"
  expect (!execution.isEmpty && execution == (← stringField storedTrace "executionId") &&
    event == (← stringField storedTrace "event") && decide (key = traceKey) &&
    (← stringField frame "frameSha256") == (← stringField storedTrace "frameSha256")) "posted frame differs from its stored trace"
  let relationAtom ← exactAtom graph key
  let semantic ← field relation "semantic"
  let expectedSemantic ← Json.parse (← bodyFor graph relationAtom.content)
  expect (semantic.compress == expectedSemantic.compress) "posted relation payload differs from its graph object"
  let references : List String ← fromJson? (← field semantic "exceptionRefs")
  let roles ← (← field frame "roles").getArr?
  let selected ← roles.toList.mapM fun wireRole => do
    let role : OrderedRole ← fromJson? wireRole
    let participant ← exactAtom graph role.key
    expect ((← stringField wireRole "contentUtf8") == (← bodyFor graph participant.content))
      "posted role text differs from its graph object"
    return role
  let path : List String ← fromJson? (← field observation "path")
  let ancestry : List Binding ← fromJson? (← field observation "ancestry")
  let stepEvent ← projectEvent inputEvent event
  return ⟨path, ancestry, revision, ⟨key, ← stringField relation "owner", stepEvent, selected, references⟩⟩

structure RawProjection where
  revision : Nat
  program : Program
  observed : List Dispatch

def rawContract := "hswm-composed-semantic-raw-witness/v1"

def projectRawWitness (input : Json) : Except String RawProjection := do
  expect ((← stringField input "contract") == rawContract) "invalid serialized witness contract"
  let inputEvent ← match field input "inputEvent" with
    | .error _ => .ok none
    | .ok value => some <$> value.getStr?
  let state ← Json.parse (← stringField input "graph")
  let revision ← (← field state "revision").getNat?
  let atoms ← fromJson? (← field state "atoms")
  let objects ← fromJson? (← field input "objects")
  let graph : Graph := ⟨revision, atoms, objects⟩
  let key : Key ← fromJson? (← field input "root")
  let program ← decodeGraphProgram graph 5 key
  let dispatch := expected graph.revision program
  expect (!dispatch.isEmpty && dispatch.length <= 16) "serialized witness has invalid step count"
  let observed := (← (← field input "observed").getArr?).toList
  expect (observed.length <= 16) "too many wire observations"
  return ⟨graph.revision, program, ← observed.mapM (decodePosted graph inputEvent)⟩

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

def contract := "hswm-composed-semantic-execution-witness/v1"

private def inspect (text : String) : Except String Json := do
  let input ← Json.parse text
  let version ← stringField input "contract"
  if version == rawContract then
    let projection ← projectRawWitness input
    return Json.mkObj [("contract", toJson rawContract),
      ("accepted", toJson (accepted projection.revision projection.program projection.observed)),
      ("planned", toJson (expected projection.revision projection.program).length),
      ("observed", toJson projection.observed.length)]
  if version != contract then throw "invalid witness contract"
  let revision ← (← field input "stateRevision").getNat?
  let program ← decodeProgram 5 (← field input "program")
  let observed : List Dispatch ← fromJson? (← field input "observed")
  let planned := expected revision program
  if planned.isEmpty || planned.length > 16 then throw "program step count is outside runtime bounds"
  return Json.mkObj [("contract", toJson contract), ("accepted", toJson (accepted revision program observed)),
    ("planned", toJson planned.length), ("observed", toJson observed.length)]

end HSWM.ComposedSemanticExecution

def main : IO UInt32 := do
  let input ← IO.getStdin >>= (·.readToEnd)
  match HSWM.ComposedSemanticExecution.inspect input with
  | .ok result =>
    (← IO.getStdout).putStrLn result.compress
    return 0
  | .error error =>
    IO.eprintln error
    return 2
