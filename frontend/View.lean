import Lean.Data.Json
import Machine

open Lean Relay

-- The DOM adapter only applies properties named here. No HTML injection.
inductive Binding where
  | visible (selector : String) (condition : Control)
  | enabled (selector : String) (condition : Control)
  | text (selector : String) (condition : Control) (yes no : String)

def bindings : List Binding := [
  .visible "#locked" .locked, .enabled "#unlock" .unlock,
  .visible "form" .form, .enabled "#user" .editing, .enabled "#pin" .editing,
  .enabled "#register" .register, .visible "#vault" .credential,
  .enabled "#save" .save, .visible "#lock" .lock, .enabled "#connect" .connect,
  .enabled "#copy" .mayCopy, .visible "#session" .terminal,
  .text "#register" .credential "Public key" "Set up Titan",
  .text "#label" .credential "Registered · WebAuthn" "Google Titan · WebAuthn",
  .text "#subtitle" .locked "Your saved profile is locked on this device." "Access Codex and your terminal over SSH.",
  .text "#save" .lock "Save changes" "Encrypt & save"]

def Binding.json : Binding → Json
  | .visible selector c => json% [ $selector, "hidden", $(c.ctorIdx), false, true ]
  | .enabled selector c => json% [ $selector, "disabled", $(c.ctorIdx), false, true ]
  | .text selector c yes no => json% [ $selector, "textContent", $(c.ctorIdx), $yes, $no ]

-- Build-time rendering of the deterministic pixel-art header. Group rectangles
-- by layer so the browser only needs a gradient and fillRect.
namespace Landscape
structure Scene where
  seed : Nat := 35
  layers : Array Json := #[]
  rects : Array (Array Int) := #[]

abbrev Paint := StateM Scene

def sample (limit : Nat) : Paint Nat := do
  let s := (← get).seed * 16807 % 2147483647
  modify fun m => {m with seed := s}
  return s * limit / 2147483647

def rect (x y : Int) (w h : Int := 1) : Paint Unit :=
  modify fun m => {m with rects := m.rects.push #[x,y,w,h]}

def layer (color : String) : Paint Unit :=
  modify fun m => {m with layers := m.layers.push (toJson (color, m.rects)), rects := #[]}

def ridge (color : String) (points : Array Nat) (trees : Nat) : Paint Unit := do
  for x in [:300] do
    let p := x * (points.size - 1)
    let j := p / 300
    let y := (points[j]! * (300 - p%300) + points[j+1]! * (p%300) + (← sample 600)) / 300
    rect x y 1 (74 - (y : Int))
    if trees > 0 then
      if (← sample 100) < 22 then
        let dist := (x - 150) + (150 - x)
        let height := (← sample ((30 + dist)*trees)) / 150 + 3
        for k in [:height] do
          let r : Int := ((k * 16 * (100 - k%4 * 12)) / 10000 : Nat)
          rect (x-r) ((y : Int)-height+k) (2*r+1) 2
  layer color

def paint : Paint Unit := do
  let mut stars : Array (Int × Int) := #[]
  for i in [:83] do
    let x : Int := ← sample 300
    let y : Int := ← sample 35
    rect x y
    if i % 16 == 0 then stars := stars.push (x,y)
  layer "#fff0d6aa"
  for (x,y) in stars do
    rect (x-1) y 3 1
    rect x (y-1) 1 3
  layer "#ffeadf"
  for j in [:29] do
    if j == 14 then layer "#fff2bd"
    if j > 18 && j%4 == 2 then continue
    let d := j-14 + (14-j)
    let w : Int := (Nat.sqrt (4*(210-d*d)) + 1) / 2
    rect (184-w) (21+j) (2*w) 1
  layer "#ffcd90"
  for _ in [:42] do rect (← sample 300) (23+(← sample 20)) (← sample 27) 1
  layer "#b2ffe455"
  ridge "#649a88" #[38,29,38,45,34,44,36,48,55,46,38,44,31,40,36] 0
  ridge "#346369" #[45,33,41,24,36,42,52,45,52,58,48,45,32,39,26,37] 0
  ridge "#21414a" #[36,42,48,42,57,60,66,55,54,40,45] 9
  ridge "#162931" #[46,53,61,66,65,73,76,68,66,54,49] 34

def scene : Json := json% {
  gradient:["#132631","#225356","#56948a","#b3d59e","#ffe4ac"],
  layers: $((paint.run {}).2.layers)
}
end Landscape
