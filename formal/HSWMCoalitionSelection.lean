import Lean.Data.Json

/-!
# Local coalition selection

Each ordered group is the already resolved offer set for one required role.
The selector chooses distinct members with minimum declared reservation
within the reservation and dispatch-step limits, breaking ties by Cartesian
order. The adapter obtains step counts from the native plans and owns context,
owner and revision validation. Declared reservations model neither transport
cost nor task effectiveness.
-/

namespace HSWM.CoalitionSelection

open Lean

structure Offer where
  id : String
  memberId : String
  reservation : Nat
  steps : Nat
deriving DecidableEq, FromJson

abbrev Coalition := List Offer

def cost (offers : Coalition) : Nat :=
  (offers.map Offer.reservation).sum

def dispatchSteps (offers : Coalition) : Nat :=
  (offers.map Offer.steps).sum

def chooses : List (List Offer) → Coalition → Prop
  | [], choice => choice = []
  | _ :: _, [] => False
  | group :: groups, offer :: choice => offer ∈ group ∧ chooses groups choice

def cartesian : List (List Offer) → List Coalition
  | [] => [[]]
  | group :: groups => group.flatMap fun offer => (cartesian groups).map (offer :: ·)

theorem mem_cartesian_iff (groups : List (List Offer)) (choice : Coalition) :
    choice ∈ cartesian groups ↔ chooses groups choice := by
  induction groups generalizing choice with
  | nil => simp [cartesian, chooses]
  | cons group groups ih =>
    cases choice with
    | nil => simp [cartesian, chooses, List.mem_flatMap]
    | cons offer rest => simp [cartesian, chooses, List.mem_flatMap, ih]

def feasible (groups : List (List Offer)) (budget maximumSteps : Nat) (choice : Coalition) : Prop :=
  chooses groups choice ∧ (choice.map Offer.memberId).Nodup ∧ cost choice ≤ budget ∧ dispatchSteps choice ≤ maximumSteps

def candidates (groups : List (List Offer)) (budget maximumSteps : Nat) : List Coalition :=
  (cartesian groups).filter fun choice =>
    decide ((choice.map Offer.memberId).Nodup ∧ cost choice ≤ budget ∧ dispatchSteps choice ≤ maximumSteps)

theorem mem_candidates_iff (groups : List (List Offer)) (budget maximumSteps : Nat) (choice : Coalition) :
    choice ∈ candidates groups budget maximumSteps ↔ feasible groups budget maximumSteps choice := by
  simp [candidates, feasible, mem_cartesian_iff]

def stableMin : List Coalition → Option Coalition
  | [] => none
  | choice :: rest =>
    match stableMin rest with
    | none => some choice
    | some best => if cost choice ≤ cost best then some choice else some best

theorem stableMin_none_iff (choices : List Coalition) :
    stableMin choices = none ↔ choices = [] := by
  cases choices with
  | nil => simp [stableMin]
  | cons choice rest =>
    cases h : stableMin rest with
    | none => simp [stableMin, h]
    | some best =>
      by_cases le : cost choice ≤ cost best <;> simp [stableMin, h, le]

def firstMinimum (choices : List Coalition) (chosen : Coalition) : Prop :=
  ∃ earlier later, choices = earlier ++ chosen :: later ∧
    (∀ choice ∈ earlier, cost chosen < cost choice) ∧
    ∀ choice ∈ later, cost chosen ≤ cost choice

theorem stableMin_first {choices : List Coalition} {chosen : Coalition}
    (h : stableMin choices = some chosen) : firstMinimum choices chosen := by
  induction choices generalizing chosen with
  | nil => simp [stableMin] at h
  | cons choice rest ih =>
    cases hRest : stableMin rest with
    | none =>
      have empty : rest = [] := (stableMin_none_iff rest).mp hRest
      have same : choice = chosen := by simpa [stableMin, hRest] using h
      subst chosen
      exact ⟨[], [], by simp [empty], by simp, by simp⟩
    | some best =>
      obtain ⟨earlier, later, split, earlierBound, laterBound⟩ := ih hRest
      by_cases le : cost choice ≤ cost best
      · have same : choice = chosen := by simpa [stableMin, hRest, le] using h
        subst chosen
        refine ⟨[], rest, rfl, by simp, ?_⟩
        intro other mem
        rw [split] at mem
        rcases List.mem_append.mp mem with first | last
        · exact Nat.le_trans le (Nat.le_of_lt (earlierBound other first))
        · rcases List.mem_cons.mp last with rfl | laterMem
          · exact le
          · exact Nat.le_trans le (laterBound other laterMem)
      · have same : best = chosen := by simpa [stableMin, hRest, le] using h
        subst chosen
        refine ⟨choice :: earlier, later, by simp [split], ?_, laterBound⟩
        intro other mem
        rcases List.mem_cons.mp mem with rfl | earlierMem
        · omega
        · exact earlierBound other earlierMem

def select (groups : List (List Offer)) (budget maximumSteps : Nat) : Option Coalition :=
  stableMin (candidates groups budget maximumSteps)

def appendGroup (prefixes : List Coalition) (group : List Offer) : List Coalition :=
  prefixes.flatMap fun picks => group.map fun offer => picks ++ [offer]

theorem fold_cartesian_general (groups : List (List Offer)) (prefixes : List Coalition) :
    groups.foldl appendGroup prefixes = prefixes.flatMap fun picks => (cartesian groups).map (picks ++ ·) := by
  induction groups generalizing prefixes with
  | nil => simp [cartesian]
  | cons group groups ih =>
    rw [List.foldl_cons, ih]
    simp [appendGroup, cartesian, List.flatMap_assoc, List.flatMap_map, List.map_flatMap,
      List.map_map, Function.comp_def, List.append_assoc]

def keepEarlier (first second : Option Coalition) : Option Coalition :=
  match first, second with
  | none, _ => second
  | some _, none => first
  | some a, some b => if cost a ≤ cost b then first else second

theorem keepEarlier_assoc (a b c : Option Coalition) :
    keepEarlier (keepEarlier a b) c = keepEarlier a (keepEarlier b c) := by
  cases a <;> cases b <;> cases c <;> simp [keepEarlier]
  case some.some.none x y =>
    by_cases xy : cost x ≤ cost y <;> simp [xy]
  case some.some.some x y z =>
    by_cases xy : cost x ≤ cost y <;>
      by_cases yz : cost y ≤ cost z <;>
      by_cases xz : cost x ≤ cost z <;>
      simp [xy, yz, xz] <;> omega

private theorem stableMin_cons (choice : Coalition) (rest : List Coalition) :
    stableMin (choice :: rest) = keepEarlier (some choice) (stableMin rest) := by
  cases h : stableMin rest <;> simp [stableMin, keepEarlier, h]

theorem fold_stableMin (choices : List Coalition) (earlier : Option Coalition) :
    choices.foldl (fun best choice => keepEarlier best (some choice)) earlier =
      keepEarlier earlier (stableMin choices) := by
  induction choices generalizing earlier with
  | nil => cases earlier <;> simp [keepEarlier, stableMin]
  | cons choice choices ih =>
    rw [List.foldl_cons, ih, stableMin_cons, keepEarlier_assoc]

/-- Model of the runtime's prefix enumeration, budget/distinctness filter and left-to-right scan. -/
def runtimeFold (groups : List (List Offer)) (budget maximumSteps : Nat) : Option Coalition :=
  let allowed := (groups.foldl appendGroup [[]]).filter fun choice =>
    decide ((choice.map Offer.memberId).Nodup ∧ cost choice ≤ budget ∧ dispatchSteps choice ≤ maximumSteps)
  allowed.foldl (fun best choice => keepEarlier best (some choice)) none

theorem runtimeFold_eq_select (groups : List (List Offer)) (budget maximumSteps : Nat) :
    runtimeFold groups budget maximumSteps = select groups budget maximumSteps := by
  unfold runtimeFold
  rw [fold_cartesian_general, fold_stableMin]
  simp [keepEarlier, select, candidates]

theorem select_held_iff (groups : List (List Offer)) (budget maximumSteps : Nat) :
    select groups budget maximumSteps = none ↔ ∀ choice, ¬ feasible groups budget maximumSteps choice := by
  rw [select, stableMin_none_iff]
  constructor
  · intro empty choice valid
    have mem := (mem_candidates_iff groups budget maximumSteps choice).mpr valid
    simp [empty] at mem
  · intro none
    cases h : candidates groups budget maximumSteps with
    | nil => rfl
    | cons choice rest =>
      have valid := (mem_candidates_iff groups budget maximumSteps choice).mp (by simp [h])
      exact False.elim (none choice valid)

theorem select_earliest_minimum {groups : List (List Offer)} {budget maximumSteps : Nat} {chosen : Coalition}
    (h : select groups budget maximumSteps = some chosen) :
    firstMinimum (candidates groups budget maximumSteps) chosen :=
  stableMin_first h

theorem select_sound_and_minimum {groups : List (List Offer)} {budget maximumSteps : Nat} {chosen : Coalition}
    (h : select groups budget maximumSteps = some chosen) :
    feasible groups budget maximumSteps chosen ∧ ∀ other, feasible groups budget maximumSteps other → cost chosen ≤ cost other := by
  obtain ⟨earlier, later, split, earlierBound, laterBound⟩ := select_earliest_minimum h
  refine ⟨(mem_candidates_iff groups budget maximumSteps chosen).mp (by simp [split]), ?_⟩
  intro other valid
  have mem := (mem_candidates_iff groups budget maximumSteps other).mpr valid
  rw [split] at mem
  rcases List.mem_append.mp mem with first | last
  · exact Nat.le_of_lt (earlierBound other first)
  · rcases List.mem_cons.mp last with rfl | laterMem
    · exact Nat.le_refl _
    · exact laterBound other laterMem

structure Selection where
  ids : List String
  reservation : Nat
  steps : Nat
deriving DecidableEq, FromJson

structure Case where
  groups : List (List Offer)
  budget : Nat
  maximumSteps : Nat
  expected : Option Selection
deriving FromJson

def check (test : Case) : Bool :=
  (select test.groups test.budget test.maximumSteps).map (fun offers => ⟨offers.map Offer.id, cost offers, dispatchSteps offers⟩) == test.expected

end HSWM.CoalitionSelection

open Lean HSWM.CoalitionSelection in
def main : IO UInt32 := do
  let input ← (← IO.getStdin).getLine
  let parsed := Json.parse input >>= fromJson? (α := Array Case)
  match parsed with
  | .error detail =>
    IO.eprintln detail
    return 2
  | .ok cases =>
    let mut checked := 0
    for item in cases do
      unless check item do
        IO.eprintln s!"Coalition selection differs at input {checked}"
        return 1
      checked := checked + 1
    IO.println (Json.mkObj [("checked", toJson checked)]).compress
    return 0
