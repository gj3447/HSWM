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

def contract := "hswm-composed-semantic-execution-witness/v1"

private def inspect (text : String) : Except String Json := do
  let input ← Json.parse text
  if (← (← field input "contract").getStr?) != contract then throw "invalid witness contract"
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
