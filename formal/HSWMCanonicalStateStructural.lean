import Lean.Data.Json
import Std.Data.HashMap
import Std.Data.HashSet
import HSWMSemanticLifecycleRefinement

/-! Schema-dependent canonical state checks over decoded v2 atoms. The caller
binds schema bytes and owns the top-level wire and state-envelope checks. -/
namespace HSWM.CanonicalStateStructural

open Lean
open HSWM.SemanticLifecycleRefinement (Key)

deriving instance FromJson, BEq, ReflBEq, LawfulBEq, Hashable for Key

def supersedesType := "hswm:reference:supersedes"
def predecessorRole := "hswm:role:predecessor"

structure Reference where
  referenceType : String
  role : String
  target : Key
deriving BEq, Hashable, FromJson

structure Provenance where
  mode : String
  sourceRef : Option Key

structure AtomView where
  key : Key
  kind : String
  owner : String
  references : List Reference
  provenance : Provenance

structure RoleContract where
  role : String
  targetKinds : List String
  minimum : Nat
  maximum : Nat

structure ReferenceContract where
  referenceType : String
  roles : List RoleContract

structure KindContract where
  kind : String
  form : String
  revisionPolicy : String
  allowedOwners : List String
  minimumArity : Nat
  referenceContracts : List ReferenceContract

structure Schema where
  schemaVersion : String
  owners : List String
  kinds : List KindContract

private def expect (condition : Bool) (detail : String) : Except String Unit :=
  if condition then .ok () else .error detail

private def lookup (value : Option α) (detail : String) : Except String α :=
  match value with
  | some found => .ok found
  | none => .error detail

private def distinct [BEq α] [Hashable α] (items : List α) : Bool := Id.run do
  let mut seen : Std.HashSet α := ∅
  for item in items do
    if seen.contains item then return false
    seen := seen.insert item
  return true

def validateSchema (schema : Schema) : Except String Unit := do
  expect (distinct schema.owners && distinct (schema.kinds.map (·.kind)))
    "duplicate canonical schema owner or kind"
  let kindNames := schema.kinds.map (·.kind)
  for kind in schema.kinds do
    expect (distinct kind.allowedOwners && kind.allowedOwners.all schema.owners.contains)
      "invalid canonical schema kind owners"
    expect ((kind.form == "ENTITY" && kind.minimumArity == 0) ||
      (kind.form == "RELATION" && kind.minimumArity > 0)) "invalid canonical schema kind arity"
    expect (distinct (kind.referenceContracts.map (·.referenceType))) "duplicate canonical schema reference type"
    for reference in kind.referenceContracts do
      expect (distinct (reference.roles.map (·.role))) "duplicate canonical schema role"
      for role in reference.roles do
        expect (role.minimum <= role.maximum && distinct role.targetKinds &&
          role.targetKinds.all kindNames.contains) "invalid canonical schema role contract"
    let predecessor := kind.referenceContracts.find? (·.referenceType == supersedesType)
    if kind.revisionPolicy == "LINEAR" then
      let predecessor ← lookup predecessor "canonical schema linear kind lacks supersedes"
      match predecessor.roles with
      | [role] =>
        expect (role.role == predecessorRole && role.minimum == 0 && role.maximum == 1 &&
          role.targetKinds.contains kind.kind) "invalid canonical schema supersedes role"
      | _ => throw "invalid canonical schema supersedes role"
    else
      expect (kind.revisionPolicy == "SINGLETON" && predecessor.isNone) "invalid canonical schema revision policy"

private abbrev AtomIndex := Std.HashMap Key AtomView

/-- With unique keys, requiring every successor's exact predecessor is
equivalent to checking the latest prior revision while scanning sorted atoms. -/
private def validateRevision (index : AtomIndex) (kind : KindContract) (atom : AtomView) :
    Except String Unit := do
  let edges := atom.references.filter (·.referenceType == supersedesType)
  match atom.key.revisionId with
  | 0 => expect edges.isEmpty "canonical first revision cannot supersede an atom"
  | priorRevision + 1 =>
    expect (kind.revisionPolicy == "LINEAR") "canonical singleton kind cannot have a successor"
    let priorKey := { atom.key with revisionId := priorRevision }
    let prior ← lookup index[priorKey]? "canonical revision has no immediate predecessor"
    expect (atom.kind == prior.kind && atom.owner == prior.owner) "canonical revision changes kind or owner"
    match edges with
    | [edge] =>
      expect (edge.target == priorKey) "canonical revision must supersede its exact predecessor"
    | _ => throw "canonical revision must supersede its exact predecessor"

private def validateAtom (schema : Schema) (index predecessors : AtomIndex) (atom : AtomView) :
    Except String Unit := do
  expect (atom.key.schemaVersion == schema.schemaVersion) "canonical atom belongs to a different schema"
  let kind ← lookup (schema.kinds.find? (·.kind == atom.kind)) "canonical atom kind is undeclared"
  expect (schema.owners.contains atom.owner && kind.allowedOwners.contains atom.owner)
    "canonical atom owner is outside the schema kind registry"
  expect (atom.provenance.mode != "MIGRATION" &&
    (atom.provenance.mode != "BOOTSTRAP" || atom.provenance.sourceRef.isNone) &&
    (atom.provenance.mode != "DERIVATION" || atom.provenance.sourceRef.isSome))
    "invalid canonical atom provenance mode or source"
  if let some source := atom.provenance.sourceRef then
    expect (index.contains source) "canonical provenance source is absent"
  expect (distinct atom.references) "duplicate canonical typed reference"
  for reference in atom.references do
    let contract ← lookup (kind.referenceContracts.find? (·.referenceType == reference.referenceType))
      "canonical reference type is undeclared"
    let role ← lookup (contract.roles.find? (·.role == reference.role)) "canonical reference role is undeclared"
    let target ← lookup index[reference.target]? "canonical role target is absent"
    expect (role.targetKinds.contains target.kind) "canonical role target kind is forbidden"
  for contract in kind.referenceContracts do
    for role in contract.roles do
      let count := (atom.references.filter fun reference =>
        reference.referenceType == contract.referenceType && reference.role == role.role).length
      expect (role.minimum <= count && count <= role.maximum) "canonical role cardinality is outside schema bounds"
  let arity := (atom.references.filter (·.referenceType != supersedesType)).length
  expect (kind.form != "RELATION" || kind.minimumArity <= arity) "canonical relation is below its schema arity"
  validateRevision predecessors kind atom

private def checkProvenancePath (index : AtomIndex) (done : Std.HashSet Key) :
    Nat → Key → Std.HashSet Key → Except String (Std.HashSet Key)
  | 0, _, _ => .error "canonical provenance path exceeds state size"
  | steps + 1, key, path => do
    if done.contains key then return path.fold (fun visited item => visited.insert item) done
    if path.contains key then throw "canonical provenance contains a cycle"
    let current ← lookup index[key]? "canonical provenance source is absent"
    let path := path.insert key
    match current.provenance.sourceRef with
    | none => return path.fold (fun visited item => visited.insert item) done
    | some source => checkProvenancePath index done steps source path

private def validateAcyclicProvenance (index : AtomIndex) (atoms : List AtomView) : Except String Unit := do
  let mut done : Std.HashSet Key := ∅
  let steps := atoms.length + 1
  for atom in atoms do
    unless done.contains atom.key do
      done ← checkProvenancePath index done steps atom.key ∅

private def indexAtoms (atoms : List AtomView) : AtomIndex :=
  atoms.foldl (fun seen atom => seen.insert atom.key atom) ∅

def validateState (schema : Schema) (schemaVersion : String) (atoms : List AtomView) :
    Except String Unit := do
  expect (schemaVersion == schema.schemaVersion) "canonical state and pinned schema versions differ"
  validateSchema schema
  let index := indexAtoms atoms
  expect (index.size == atoms.length) "duplicate canonical graph key"
  atoms.forM (validateAtom schema index index)
  validateAcyclicProvenance index atoms

/-- Validate the write guards against one ordered transition. References to
existing atoms must have been read. Targets supplied by the same write batch
are checked against the batch index. Later commits cannot supply either. -/
def validateTransitionWrites (schema : Schema) (bootstrapClosed : Bool) (before : List AtomView)
    (readSet : List Key) (writes : List AtomView) : Except String Unit := do
  let previous := indexAtoms before
  let reads : Std.HashSet Key := readSet.foldl (fun seen key => seen.insert key) ∅
  let written := writes.map (fun atom => (atom.key.schemaVersion, atom.key.lineageId, atom.key.atomUid))
  expect (!writes.isEmpty && distinct written) "replay writes more than one revision of a logical atom"
  expect (writes.all (fun atom => !previous.contains atom.key)) "replay overwrites a canonical key"
  if bootstrapClosed then
    expect (writes.all (·.provenance.mode != "BOOTSTRAP")) "replay uses bootstrap provenance after bootstrap closed"
  let index := writes.foldl (fun seen atom => seen.insert atom.key atom) previous
  for atom in writes do
    validateAtom schema index previous atom
    for target in (atom.references.map (·.target)) ++ atom.provenance.sourceRef.toList do
      expect (!previous.contains target || reads.contains target) "replay reference or source is absent from the read set"
  validateAcyclicProvenance index (before ++ writes)

end HSWM.CanonicalStateStructural
