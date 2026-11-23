import Init.Data.Rat.Lemmas
import Init.GrindInstances.Ring.Rat

/-!
# Eliminate one zero-input coordinate from exact ridge statistics

The eliminated column may be correlated with any number of retained features.
Reduce both the precision matrix and the response vector. The same elimination
also applies to the inverse-precision solve used for exploration variance.
These are exact rational equations, independent of any numerical solver.
-/

namespace HSWM.SchurActivationMap

abbrev Vector (n : Nat) := Fin n → Rat
abbrev Matrix (n : Nat) := Fin n → Vector n

structure Full (n : Nat) where
  active : Matrix n
  cross : Vector n
  diagonal : Rat
  response : Vector n
  dormantResponse : Rat
  observations : Nat

structure Reduced (n : Nat) where
  active : Matrix n
  response : Vector n
  observations : Nat

def project (policy : Full n) : Reduced n :=
  ⟨fun i j => policy.active i j - policy.cross i * policy.cross j / policy.diagonal,
    fun i => policy.response i - policy.cross i * policy.dormantResponse / policy.diagonal,
    policy.observations⟩

private def sum : (n : Nat) → Vector n → Rat
  | 0, _ => 0
  | n + 1, v => v 0 + sum n (fun i => v i.succ)

def dot (x y : Vector n) : Rat := sum n (fun i => x i * y i)

private theorem sum_sub (n : Nat) (x y : Vector n) :
    sum n (fun i => x i - y i) = sum n x - sum n y := by
  induction n with
  | zero => simp [sum, Rat.sub_eq_add_neg, Rat.add_zero]
  | succ n ih =>
    simp only [sum, ih]
    grind

private theorem sum_scale (n : Nat) (x : Vector n) (c : Rat) :
    sum n (fun i => c * x i) = c * sum n x := by
  induction n with
  | zero => simp [sum]
  | succ n ih =>
    simp only [sum, ih, Rat.mul_add]

def fullSolution (policy : Full n) (x : Vector n) (z : Rat) : Prop :=
  (∀ i, dot (policy.active i) x + policy.cross i * z = policy.response i) ∧
    dot policy.cross x + policy.diagonal * z = policy.dormantResponse

def reducedSolution (policy : Reduced n) (x : Vector n) : Prop :=
  ∀ i, dot (policy.active i) x = policy.response i

def recoverDormant (policy : Full n) (x : Vector n) : Rat :=
  (policy.dormantResponse - dot policy.cross x) / policy.diagonal

private theorem projected_row (policy : Full n) (x : Vector n) (i : Fin n) :
    dot ((project policy).active i) x =
      dot (policy.active i) x - (policy.cross i / policy.diagonal) * dot policy.cross x := by
  unfold project dot
  change
    sum n (fun j => (policy.active i j - policy.cross i * policy.cross j / policy.diagonal) * x j) =
      sum n (fun j => policy.active i j * x j) -
        (policy.cross i / policy.diagonal) * sum n (fun j => policy.cross j * x j)
  have row :
      (fun j => (policy.active i j - policy.cross i * policy.cross j / policy.diagonal) * x j) =
      (fun j => policy.active i j * x j - (policy.cross i / policy.diagonal) * (policy.cross j * x j)) := by
    funext j
    simp only [Rat.div_def]
    grind
  rw [row, sum_sub, sum_scale]

theorem eliminate_dormant_coordinate (policy : Full n) (x : Vector n) (z : Rat)
    (nonzero : policy.diagonal ≠ 0) :
    fullSolution policy x z ↔ reducedSolution (project policy) x ∧ z = recoverDormant policy x := by
  have bottom : dot policy.cross x + policy.diagonal * z = policy.dormantResponse ↔
      z = recoverDormant policy x := by
    constructor
    · intro equation
      unfold recoverDormant
      have h : policy.dormantResponse - dot policy.cross x = z * policy.diagonal := by grind
      rw [h, Rat.mul_div_cancel nonzero]
    · intro equation
      rw [equation]
      have h : policy.diagonal * recoverDormant policy x = policy.dormantResponse - dot policy.cross x := by
        unfold recoverDormant
        rw [Rat.mul_comm, Rat.div_mul_cancel nonzero]
      rw [h]
      grind
  have top (hz : z = recoverDormant policy x) (i : Fin n) :
      dot (policy.active i) x + policy.cross i * z = policy.response i ↔
        dot ((project policy).active i) x = (project policy).response i := by
    rw [projected_row, hz]
    simp only [project, recoverDormant, Rat.div_def]
    constructor <;> intro h <;> grind
  constructor
  · rintro ⟨rows, equation⟩
    have hz := bottom.mp equation
    exact ⟨fun i => (top hz i).mp (rows i), hz⟩
  · rintro ⟨rows, hz⟩
    exact ⟨fun i => (top hz i).mpr (rows i), bottom.mpr hz⟩

/-- An inverse-precision input with zero dormant component has its original
retained RHS after reduction. Thus both the mean and the variance keep their
retained solve; neither requires a floating-point equality hypothesis here. -/
theorem retained_rhs_for_exploration (policy : Full n) (input : Vector n) :
    (project { policy with response := input, dormantResponse := 0 }).response = input := by
  funext i
  simp [project, Rat.div_def, Rat.sub_eq_add_neg, Rat.add_zero]

def learnFull (policy : Full n) (event : Vector n) (dormant reward : Rat) : Full n :=
  ⟨fun i j => policy.active i j + event i * event j,
    fun i => policy.cross i + event i * dormant, policy.diagonal + dormant * dormant,
    fun i => policy.response i + reward * event i, policy.dormantResponse + reward * dormant,
    policy.observations + 1⟩

def learnReduced (policy : Reduced n) (event : Vector n) (reward : Rat) : Reduced n :=
  ⟨fun i j => policy.active i j + event i * event j,
    fun i => policy.response i + reward * event i, policy.observations + 1⟩

theorem learn_commutes_on_zero_dormant (policy : Full n) (event : Vector n) (reward : Rat) :
    project (learnFull policy event 0 reward) = learnReduced (project policy) event reward := by
  simp only [project, learnFull, learnReduced, Rat.mul_zero, Rat.add_zero]
  congr 1
  · funext i j
    grind
  · funext i
    grind

theorem learns_same_retained_history (policy : Full n) (observations : List (Vector n × Rat)) :
    project (observations.foldl (fun state (x, r) => learnFull state x 0 r) policy) =
      observations.foldl (fun state (x, r) => learnReduced state x r) (project policy) := by
  induction observations generalizing policy with
  | nil => rfl
  | cons next tail ih =>
    rw [List.foldl_cons, List.foldl_cons, ih, learn_commutes_on_zero_dormant]

end HSWM.SchurActivationMap
