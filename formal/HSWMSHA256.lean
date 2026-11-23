import Init.Data.ByteArray
import Init.Data.UInt

namespace HSWM.SHA256

-- FIPS 180-4 §§4.1.2, 4.2.2, 5.1.1, 5.3.3 and 6.2.
private def roundConstants : Array UInt32 := #[
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]

private structure State where
  a : UInt32
  b : UInt32
  c : UInt32
  d : UInt32
  e : UInt32
  f : UInt32
  g : UInt32
  h : UInt32

private def initial : State :=
  ⟨0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19⟩

private def rotateRight (word count : UInt32) : UInt32 :=
  (word >>> count) ||| (word <<< (32 - count))

private def pad (input : ByteArray) : ByteArray := Id.run do
  let mut bytes := input.push 0x80
  let zeroCount := (64 + 56 - bytes.size % 64) % 64
  for _ in [:zeroCount] do
    bytes := bytes.push 0
  let bitLength := UInt64.ofNat input.size * 8
  for index in [:8] do
    bytes := bytes.push ((bitLength >>> UInt64.ofNat (8 * (7 - index))).toUInt8)
  return bytes

private def readWord (bytes : ByteArray) (offset : Nat) : UInt32 :=
  (bytes[offset]!.toUInt32 <<< 24) ||| (bytes[offset + 1]!.toUInt32 <<< 16) |||
    (bytes[offset + 2]!.toUInt32 <<< 8) ||| bytes[offset + 3]!.toUInt32

private def schedule (bytes : ByteArray) (offset : Nat) : Array UInt32 := Id.run do
  let mut words := Array.emptyWithCapacity 64
  for index in [:16] do
    words := words.push (readWord bytes (offset + 4 * index))
  for index in [16:64] do
    let earlier := words[index - 15]!
    let later := words[index - 2]!
    let sum0 := rotateRight earlier 7 ^^^ rotateRight earlier 18 ^^^ (earlier >>> 3)
    let sum1 := rotateRight later 17 ^^^ rotateRight later 19 ^^^ (later >>> 10)
    words := words.push (words[index - 16]! + sum0 + words[index - 7]! + sum1)
  return words

private def compress (previous : State) (words : Array UInt32) : State := Id.run do
  let mut state := previous
  for index in [:64] do
    let sum0 := rotateRight state.a 2 ^^^ rotateRight state.a 13 ^^^ rotateRight state.a 22
    let sum1 := rotateRight state.e 6 ^^^ rotateRight state.e 11 ^^^ rotateRight state.e 25
    let choose := (state.e &&& state.f) ^^^ ((~~~state.e) &&& state.g)
    let majority := (state.a &&& state.b) ^^^ (state.a &&& state.c) ^^^ (state.b &&& state.c)
    let first := state.h + sum1 + choose + roundConstants[index]! + words[index]!
    let second := sum0 + majority
    state := ⟨first + second, state.a, state.b, state.c, state.d + first, state.e, state.f, state.g⟩
  return ⟨previous.a + state.a, previous.b + state.b, previous.c + state.c, previous.d + state.d,
    previous.e + state.e, previous.f + state.f, previous.g + state.g, previous.h + state.h⟩

/-- SHA-256 of a byte array, encoded as 64 lowercase hexadecimal digits. -/
def digest (input : ByteArray) : String := Id.run do
  let bytes := pad input
  let mut state := initial
  for block in [:bytes.size / 64] do
    state := compress state (schedule bytes (64 * block))
  let mut result := ""
  for word in #[state.a, state.b, state.c, state.d, state.e, state.f, state.g, state.h] do
    for index in [:8] do
      let digit := ((word >>> UInt32.ofNat (4 * (7 - index))) &&& 0xf).toNat
      result := result.push (Char.ofNat (if digit < 10 then 48 + digit else 87 + digit))
  return result

def digestUtf8 (text : String) : String :=
  digest text.toUTF8

end HSWM.SHA256
