/-
Append-only (supersede) revisions commute when they are independent.

Model of an HSWM canonical journal commit, reduced to what the guard and the
per-atom revision counter see:
* a state maps each atom key to its current revision (`none` = absent);
* a commit carries preconditions `pre` (key, expected current revision) — its read
  set and the pre-state of every atom it writes — and the list of keys it writes;
* writing a key appends a new revision: absent ↦ 0, revision r ↦ r + 1. Nothing is
  ever deleted, matching `lifecycle = ADMITTED` with `supersedes` in the runtime.

`swap` states that two commits whose writes are not mentioned in each other's
preconditions can be applied in either order with every guard still passing and
the same final state. This is the parallel-independence (local Church–Rosser)
statement specialised to append-only rewriting; no deletion means no dangling
condition is needed. It is a model theorem, not a proof about the TypeScript
runtime; `_research/category_theory_world_model_v1/revision_independence.py`
checks the same condition on recorded journals.
-/

namespace HSWMAppendOnlyIndependence

variable {α : Type} [DecidableEq α]

abbrev State (α : Type) := α → Option Nat

def bump : Option Nat → Option Nat
  | none => some 0
  | some r => some (r + 1)

def bumpN : Nat → Option Nat → Option Nat
  | 0, o => o
  | n + 1, o => bumpN n (bump o)

def cnt (j : α) : List α → Nat
  | [] => 0
  | k :: ks => (if k = j then 1 else 0) + cnt j ks

def setRev (s : State α) (k : α) : State α :=
  fun j => if j = k then bump (s j) else s j

def writeAll (s : State α) : List α → State α
  | [] => s
  | k :: ks => writeAll (setRev s k) ks

structure Commit (α : Type) where
  pre : List (α × Option Nat)
  writes : List α

def guard (s : State α) (pre : List (α × Option Nat)) : Bool :=
  pre.all (fun p => decide (s p.1 = p.2))

def step (c : Commit α) (s : State α) : Option (State α) :=
  if guard s c.pre then some (writeAll s c.writes) else none

def Independent (u v : Commit α) : Prop :=
  (∀ k, k ∈ u.writes → ∀ p, p ∈ v.pre → p.1 ≠ k) ∧
  (∀ k, k ∈ v.writes → ∀ p, p ∈ u.pre → p.1 ≠ k)

theorem bumpN_add (m n : Nat) (o : Option Nat) : bumpN m (bumpN n o) = bumpN (n + m) o := by
  induction n generalizing o with
  | zero => simp [bumpN]
  | succ n ih =>
    show bumpN m (bumpN n (bump o)) = bumpN (n + 1 + m) o
    rw [ih (bump o), show n + 1 + m = (n + m) + 1 by omega]
    rfl

theorem writeAll_apply (s : State α) (ws : List α) (j : α) :
    writeAll s ws j = bumpN (cnt j ws) (s j) := by
  induction ws generalizing s with
  | nil => rfl
  | cons k ks ih =>
    show writeAll (setRev s k) ks j = bumpN ((if k = j then 1 else 0) + cnt j ks) (s j)
    rw [ih (setRev s k)]
    by_cases h : j = k
    · subst h
      simp only [setRev, if_true]
      rw [show 1 + cnt j ks = cnt j ks + 1 by omega]
      rfl
    · have hk : ¬ k = j := fun e => h e.symm
      simp [setRev, h, hk]

theorem cnt_eq_zero (j : α) (ws : List α) (h : j ∉ ws) : cnt j ws = 0 := by
  induction ws with
  | nil => rfl
  | cons k ks ih =>
    have hk : ¬ k = j := fun e => h (e ▸ List.mem_cons_self)
    have hrest : j ∉ ks := fun m => h (List.mem_cons_of_mem k m)
    simp [cnt, hk, ih hrest]

theorem writeAll_comm (s : State α) (us vs : List α) :
    writeAll (writeAll s us) vs = writeAll (writeAll s vs) us := by
  funext j
  rw [writeAll_apply, writeAll_apply, writeAll_apply, writeAll_apply,
    bumpN_add, bumpN_add, Nat.add_comm]

theorem guard_untouched (s : State α) (ws : List α) (pre : List (α × Option Nat))
    (h : ∀ k, k ∈ ws → ∀ p, p ∈ pre → p.1 ≠ k) :
    guard (writeAll s ws) pre = guard s pre := by
  induction pre with
  | nil => rfl
  | cons p ps ih =>
    have hp : p.1 ∉ ws := fun m => h p.1 m p List.mem_cons_self rfl
    have hs : writeAll s ws p.1 = s p.1 := by
      rw [writeAll_apply, cnt_eq_zero p.1 ws hp]; rfl
    have hrest : ∀ k, k ∈ ws → ∀ q, q ∈ ps → q.1 ≠ k :=
      fun k hk q hq => h k hk q (List.mem_cons_of_mem p hq)
    simp only [guard, List.all_cons] at ih ⊢
    rw [hs, ih hrest]

/-- Independent append-only commits commute: both orders pass every guard and agree. -/
theorem swap (u v : Commit α) (s s₁ s₂ : State α) (hi : Independent u v)
    (h₁ : step u s = some s₁) (h₂ : step v s₁ = some s₂) :
    ∃ t, step v s = some t ∧ step u t = some s₂ := by
  unfold step at h₁ h₂
  by_cases gu : guard s u.pre = true
  · rw [if_pos gu] at h₁
    cases h₁
    by_cases gv : guard (writeAll s u.writes) v.pre = true
    · rw [if_pos gv] at h₂
      cases h₂
      have gv' : guard s v.pre = true := by
        rw [← guard_untouched s u.writes v.pre hi.1]; exact gv
      have gu' : guard (writeAll s v.writes) u.pre = true := by
        rw [guard_untouched s v.writes u.pre hi.2]; exact gu
      refine ⟨writeAll s v.writes, ?_, ?_⟩
      · unfold step; rw [if_pos gv']
      · unfold step; rw [if_pos gu', writeAll_comm]
    · rw [if_neg gv] at h₂; cases h₂
  · rw [if_neg gu] at h₁; cases h₁

/-- Without independence the swap can fail: a commit that reads what the other writes. -/
theorem dependent_counterexample :
    let u : Commit Nat := ⟨[(0, some 0)], [0]⟩
    let v : Commit Nat := ⟨[(0, some 1)], []⟩
    let s : State Nat := fun j => if j = 0 then some 0 else none
    ((step u s).bind (step v)).isSome = true ∧ (step v s).isNone = true := by
  decide

end HSWMAppendOnlyIndependence
