import Lean
set_option warningAsError true
open Lean

structure Tunnel where
  method : String
  path : String
  sameOrigin : Bool
  active : Nat
  destination : String
  deriving ToJson, DecidableEq

def tunnels : List Tunnel :=
  (List.range 8).map fun n => ⟨"GET", "/ssh", true, n, "127.0.0.1"⟩

-- An absent Origin or multiple Origin values never match a singleton.
def permits (method path expected : String) (origins : List String)
    (active : Nat) (destination : String) : Prop :=
  Tunnel.mk method path (decide (origins = [expected])) active destination ∈ tunnels

theorem admission (m p expected : String) (origins : List String) (n : Nat) (dst : String) :
    permits m p expected origins n dst ↔
      m = "GET" ∧ p = "/ssh" ∧ origins = [expected] ∧ n < 8 ∧ dst = "127.0.0.1" := by
  simp [permits, tunnels, List.mem_map, List.mem_range]
  constructor
  · rintro ⟨a, ha, hm, hp, ho, rfl, hd⟩
    exact ⟨hm.symm, hp.symm, ho, ha, hd.symm⟩
  · rintro ⟨hm, hp, ho, hn, hd⟩
    exact ⟨n, hn, hm.symm, hp.symm, ho, rfl, hd.symm⟩

theorem capacity (m p e : String) (os : List String) (n : Nat) (d : String)
    (h : permits m p e os n d) : n + 1 ≤ 8 := by
  exact ((admission m p e os n d).mp h).2.2.2.1

-- Closed connections release a slot. An upgrade consumes one slot only
-- after the WebSocket handshake succeeds. Rejected requests leave it unchanged.
inductive Reachable : Nat → Prop
  | empty : Reachable 0
  | opened {n m p e os d} : Reachable n → permits m p e os n d → Reachable (n+1)
  | closed {n} : Reachable (n+1) → Reachable n

theorem bounded (n : Nat) (h : Reachable n) : n ≤ 8 := by
  induction h with
  | empty => decide
  | opened _ h _ => exact capacity _ _ _ _ _ _ h
  | closed _ ih => omega

structure Asset where
  path : String
  file : String
  mime : String
  deriving ToJson, DecidableEq

def assets : List Asset := [
  ⟨"/", "index.html", "text/html"⟩,
  ⟨"/index.html", "index.html", "text/html"⟩,
  ⟨"/app.js", "app.js", "text/javascript"⟩,
  ⟨"/worker.js", "worker.js", "text/javascript"⟩,
  ⟨"/wasm_exec.js", "wasm_exec.js", "text/javascript"⟩,
  ⟨"/app.css", "app.css", "text/css"⟩,
  ⟨"/style.css", "style.css", "text/css"⟩,
  ⟨"/icon.png", "icon.png", "image/png"⟩,
  ⟨"/small.png", "small.png", "image/png"⟩,
  ⟨"/manifest.webmanifest", "manifest.webmanifest", "application/manifest+json"⟩,
  ⟨"/ssh.wasm", "ssh.wasm", "application/wasm"⟩]

def safeName (file : String) : Bool :=
  file != "" && file.toList.head? != some (Char.ofNat 46) &&
  file.toList.all (fun c => c.isAlphanum || "._-".toList.contains c)

theorem staticIsolation : ∀ a ∈ assets, safeName a.file = true ∧
    a.path ≠ "/ssh" ∧ (a.path = "/" ++ a.file ∨ (a.path = "/" ∧ a.file = "index.html")) := by
  decide

theorem uniquePaths : (assets.map Asset.path).Nodup := by decide

def main : IO Unit := IO.println (Json.mkObj [
  ("assets", toJson assets), ("tunnels", toJson tunnels)]).pretty
