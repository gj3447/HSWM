import Std

/-!
# Exact paired credit and two-candidate ordering

One binary measurement for each of base, A, B, and A+B.
The program divides the shared interaction equally and maps each signed
allocation from [-1, 1] to [0, 1]. Integer quarters represent the resulting
scores exactly. A separate weighted sum models a shared linear readout;
the hypotheses do not certify floating-point solving or statistical efficacy.
-/

namespace HSWM.PairedCreditOrdering

structure Outcomes where
  base : Bool
  a : Bool
  b : Bool
  both : Bool

def indicator (success : Bool) : Int := if success then 1 else 0

def interaction (row : Outcomes) : Int :=
  indicator row.both - indicator row.a - indicator row.b + indicator row.base

def twiceAllocationA (row : Outcomes) : Int :=
  2 * (indicator row.a - indicator row.base) + interaction row

def twiceAllocationB (row : Outcomes) : Int :=
  2 * (indicator row.b - indicator row.base) + interaction row

def quarterNormalizedA (row : Outcomes) : Int := 2 + twiceAllocationA row
def quarterNormalizedB (row : Outcomes) : Int := 2 + twiceAllocationB row
def standaloneGap (row : Outcomes) : Int := indicator row.a - indicator row.b

theorem pair_allocation_conserves (row : Outcomes) :
    twiceAllocationA row + twiceAllocationB row =
      2 * (indicator row.both - indicator row.base) := by
  unfold twiceAllocationA twiceAllocationB interaction
  omega

theorem normalized_quarters_bounded (row : Outcomes) :
    0 ≤ quarterNormalizedA row ∧ quarterNormalizedA row ≤ 4 ∧
    0 ≤ quarterNormalizedB row ∧ quarterNormalizedB row ≤ 4 := by
  cases row with
  | mk base a b both =>
    cases base <;> cases a <;> cases b <;> cases both <;> decide

theorem quarter_gap (row : Outcomes) :
    quarterNormalizedA row - quarterNormalizedB row = 2 * standaloneGap row := by
  unfold quarterNormalizedA quarterNormalizedB twiceAllocationA twiceAllocationB standaloneGap
  omega

-- Signed integer weights also represent finite rational weights after a
-- positive common denominator has been cleared.
def weightedStandalone : List (Int × Outcomes) → Int
  | [] => 0
  | (weight, row) :: rest => weight * standaloneGap row + weightedStandalone rest

def weightedQuarters : List (Int × Outcomes) → Int
  | [] => 0
  | (weight, row) :: rest =>
    weight * (quarterNormalizedA row - quarterNormalizedB row) + weightedQuarters rest

theorem shared_linear_readout (rows : List (Int × Outcomes)) :
    weightedQuarters rows = 2 * weightedStandalone rows := by
  induction rows with
  | nil => decide
  | cons entry rest ih =>
    obtain ⟨weight, row⟩ := entry
    simp only [weightedQuarters, quarter_gap, ih, weightedStandalone, Int.mul_add]
    rw [← Int.mul_assoc, Int.mul_comm weight 2, Int.mul_assoc]

theorem shared_linear_order_and_ties (rows : List (Int × Outcomes)) :
    (0 < weightedQuarters rows ↔ 0 < weightedStandalone rows) ∧
    (weightedQuarters rows = 0 ↔ weightedStandalone rows = 0) ∧
    (weightedQuarters rows < 0 ↔ weightedStandalone rows < 0) := by
  rw [shared_linear_readout]
  omega

end HSWM.PairedCreditOrdering
