import Lean.Data.Json

namespace HSWM.StrictJson

open Lean Std.Internal.Parsec Std.Internal.Parsec.String

private def unicodeEscape : Parser Char := do
  let a ← Json.Parser.hexChar
  let b ← Json.Parser.hexChar
  let c ← Json.Parser.hexChar
  let d ← Json.Parser.hexChar
  let code := (a <<< 12) ||| (b <<< 8) ||| (c <<< 4) ||| d
  if code < 0xd800 || code >= 0xe000 then
    return Char.ofNat code.toNat
  else if code < 0xdc00 then
    Json.Parser.finishSurrogatePair code
  else
    fail "unpaired JSON surrogate"

private partial def stringCore (text : String) : Parser String := do
  match ← any with
  | '"' => return text
  | '\\' =>
    let decoded ← if (← peek!) == 'u' then skip *> unicodeEscape else Json.Parser.escapedChar
    stringCore (text.push decoded)
  | char =>
    if char.val < 0x20 then fail "unescaped JSON control character"
    else stringCore (text.push char)

def quotedString : Parser String :=
  skipChar '"' *> stringCore ""

private def number : Parser Json := do
  let significand ← Json.Parser.numWithDecimals
  let shifted ← match ← peek? with
    | some 'e' | some 'E' => do
      skip
      let negative := (← peek?) == some '-'
      if negative || (← peek?) == some '+' then skip
      let exponent ← Json.Parser.natMaybeZero
      if significand.mantissa == 0 then pure 0
      else if negative then
        if exponent > (toString significand.mantissa.natAbs).length + 350 then pure 0
        else pure (significand.shiftr exponent)
      else if exponent > significand.exponent + 309 then
        fail "non-finite JSON number"
      else pure (significand.shiftl exponent)
    | _ => pure significand
  if shifted.toFloat.isInf || shifted.toFloat.isNaN then fail "non-finite JSON number"
  ws
  return .num shifted

mutual
  /-- Parse one value, retaining the source iterator and rejecting repeated
  decoded property names before constructing a JSON object. -/
  partial def value (depth : Nat) : Parser Json := do
    if depth > 64 then fail "JSON nesting exceeds the native depth limit"
    match ← peek! with
    | '{' =>
      skip; ws
      if (← peek!) == '}' then skip *> ws *> pure (.obj ∅)
      else objectEntries (depth + 1) ∅
    | '[' =>
      skip; ws
      if (← peek!) == ']' then skip *> ws *> pure (.arr #[])
      else arrayEntries (depth + 1) #[]
    | '"' => return .str (← quotedString <* ws)
    | '-' => number
    | char => if '0' ≤ char && char ≤ '9' then number else Json.Parser.anyCore

  private partial def objectEntries (depth : Nat) (fields : Std.TreeMap.Raw String Json) :
      Parser Json := do
    let key ← quotedString
    if fields.contains key then fail "duplicate JSON key"
    ws; skipChar ':'; ws
    let fields := fields.insert key (← value depth)
    match ← any with
    | '}' => ws *> pure (.obj fields)
    | ',' => ws *> objectEntries depth fields
    | _ => fail "expected JSON object separator"

  private partial def arrayEntries (depth : Nat) (items : Array Json) : Parser Json := do
    let items := items.push (← value depth)
    match ← any with
    | ']' => ws *> pure (.arr items)
    | ',' => ws *> arrayEntries depth items
    | _ => fail "expected JSON array separator"
end

def parse (text : String) : Except String Json :=
  (ws *> value 0 <* eof).run text

end HSWM.StrictJson
