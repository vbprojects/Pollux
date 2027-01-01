import Lean.Data.Json
import View

open Lean Relay

-- Keep JS names and the WASM enum ABI in sync with the Lean definitions.
def labels {α : Type} [Repr α] (ofNat : Nat → α) (last : Nat) : Json :=
  toJson ((List.range (last+1)).map fun i =>
    ((reprStr (ofNat i)).splitOn ".").getLast?.getD "")

def profileLabel : Profile → String
  | .legacy => "Older profile stored in plaintext. Encrypt it or use Setup guide to forget it."
  | .encrypted => "Encrypted locally · Device passkey"
  | .edited => "Changes are in memory until you save."
  | .temporary => "This tab only. Save with a device passkey to unlock with your screen lock."
  | .empty => ""

def message : Cmd → String
  | .enroll => "Verify your new SSH credential."
  | .registered => "Copy the full line to authorized_keys on your desktop, then connect."
  | .openVault | .protect => "Verify with your device passkey."
  | .saved => "Profile encrypted. Use Lock when you step away."
  | .launch => "Checking desktop identity…"
  | .sign => "Desktop verified. Verify your SSH credential."
  | .block => "Cannot read this browser’s storage. Check site permissions or forget the local profile in Setup guide."
  | _ => ""

def keys : List (String × String) := [
  ("Esc","\x1b"),("Tab","\t"),("^C","\x03"),("←","\x1b[D"),("↑","\x1b[A"),
  ("↓","\x1b[B"),("→","\x1b[C"),("↵","\r"),("^B","\x02")]

def sshType := "sk-ecdsa-sha2-nistp256@openssh.com"
def sessionName := "relay"
def tmux := "tmux new-session -A -s " ++ sessionName
def termType := "xterm-256color"

def sshLength (n : Nat) : Array UInt8 :=
  #[(n / 16777216).toUInt8, (n / 65536).toUInt8, (n / 256).toUInt8, n.toUInt8]

def sshString (s : String) := sshLength s.utf8ByteSize ++ s.toUTF8.data
def sshHeader := sshString sshType ++ sshString "nistp256" ++ sshLength 65
def rpcCommand := "relay-codex"
def oldForced := "case $SSH_ORIGINAL_COMMAND in " ++ rpcCommand ++
  ") exec codex app-server --listen stdio:// ;; *) exec " ++ tmux ++ " ;; esac"
def legacyLine := "from=\"127.0.0.1\",restrict,pty,command=\"" ++ tmux ++ "\" " ++ sshType ++ " "

-- Isolate app-server from the interactive terminal's tmux server.
-- Only a fixed command reaches the private socket. Never eval SSH input.
def persistent :=
  "s=${CODEX_HOME:-$HOME/.codex}/relay.sock; " ++
  "tmux -L relay-codex -f /dev/null new-session -d -s host codex app-server --listen \"unix://$s\" 2>/dev/null; " ++
  "i=0; while [ ! -S \"$s\" ] && [ $i -lt 60 ]; do i=$((i+1)); sleep .1; done; " ++
  "exec codex app-server proxy --sock \"$s\""
def stdioLine := legacyLine.replace tmux oldForced
def socketLine := stdioLine.replace "exec codex app-server --listen stdio://" (persistent.replace "\"" "\\\"")

-- Non-interactive SSH sessions on macOS and Ubuntu may skip shell profiles.
def preAppsLine := socketLine.replace "case $SSH_ORIGINAL_COMMAND" "export PATH=$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin; case $SSH_ORIGINAL_COMMAND"

def appsCommand := "relay-apps"
def keyLine := preAppsLine.replace "in relay-codex)" ("in " ++ appsCommand ++ ") exec pollux-apps ;; relay-codex)")

-- OpenSSH authenticates the installed key before executing its fixed command.
-- Apply the host policy to every session channel, including the app helpers.
def verifiedLine (line : String) :=
  line.replace (" " ++ sshType ++ " ") (",verify-required " ++ sshType ++ " ")

def guardedLine (policy : String) :=
  verifiedLine (keyLine.replace "case $SSH_ORIGINAL_COMMAND"
    ("pollux-apps check-auth " ++ policy ++ " || exit 77; case $SSH_ORIGINAL_COMMAND"))

def config : Json := json% {
  bindings: $(bindings.map Binding.json), scene: $(Landscape.scene),
  phases: $(labels Phase.ofNat Phase.online.ctorIdx),
  profiles: $(labels Profile.ofNat Profile.edited.ctorIdx),
  events: $(labels Event.ofNat Event.forget.ctorIdx),
  commands: $(labels Cmd.ofNat Cmd.forget.ctorIdx),
  controls: $(labels Control.ofNat Control.mayCopy.ctorIdx),
  messages: $((List.range (Cmd.forget.ctorIdx+1)).map (message ∘ Cmd.ofNat)),
  storage: $((List.range (Profile.edited.ctorIdx+1)).map (profileLabel ∘ Profile.ofNat)),
  workspace: {
    windows: "\x02w", previous: "\x02l",
    shortcuts: ["/status", "/diff", "/review", "/model", "/compact"]
  },
  keys: $(keys), sessionLabel: $(" / tmux · " ++ sessionName), idleMs: 300000,
  vault: {
    name: "relay.profile.v1", domain: "Relay SSH local profile", version: 2,
    registration: {
      pubKeyCredParams:[{type:"public-key",alg: -7},{type:"public-key",alg: -257}],
      authenticatorSelection:{authenticatorAttachment:"platform",
        residentKey:"required",requireResidentKey:true,userVerification:"required"}
    },
    saltBytes: 32, ivBytes: 12, hkdf: {name:"HKDF",hash:"SHA-256"},
    cipher: {name:"AES-GCM",length:256}, tagBits:128,
    verification:"required", legacy:["credential","user","pin"]
  },
  auth: {
    timeout:60000, verification:"discouraged", challengeBytes:32,
    registration: {
      hints:["security-key"], extensions:{credProps:true},
      pubKeyCredParams:[{type:"public-key",alg: -7}],
      authenticatorSelection:{authenticatorAttachment:"cross-platform",
        residentKey:"discouraged",requireResidentKey:false,userVerification:"required"}
    },
    algorithm:{name:"ECDSA",namedCurve:"P-256"},
    residentLine: $(verifiedLine keyLine),
    deviceLine: $(guardedLine "device-bound"), syncedLine: $(guardedLine "synced"),
    keyHeader: $(sshHeader.toList.map UInt8.toNat), keyLine: $keyLine, legacyLine: $legacyLine, stdioLine: $stdioLine, socketLine: $socketLine, preAppsLine: $preAppsLine
  },
  terminal: {rows:24,cols:80,cursorBlink:true,theme:{background:"#121c24",cursor:"#a7ec99",green:"#72d8af",black:"#202f37",yellow:"#ffd08b",blue:"#91baff",magenta:"#c7a6ff"}}
}

-- An independent oracle for the compiled module, evaluated by Lean.
def vectors : Array Nat := Id.run do
  let mut out := #[]
  for i in [:Phase.online.ctorIdx+1] do
    let s := Phase.ofNat i
    for j in [:Profile.edited.ctorIdx+1] do
      let p := Profile.ofNat j
      for k in [:Event.forget.ctorIdx+1] do
        let e := Event.ofNat k
        let c := command s p e 7 7
        out := out ++ #[c.ctorIdx, (command s p e 7 6).ctorIdx,
          (advance s c).ctorIdx, (profileAfter p c).ctorIdx, (rotate c).toNat]
        out := out ++ #[(fromWorker e).toNat, (publicKeyVisible false c).toNat, (publicKeyVisible true c).toNat]
      for k in [:Control.mayCopy.ctorIdx+1] do
        out := out.push (control s p (Control.ofNat k)).toNat
  return out

def main : IO Unit := do
  IO.FS.writeFile ".build/config.json" config.compress
  IO.FS.writeFile ".build/vectors.json" (toJson vectors).compress
  IO.FS.writeFile "../client/policy.go" (
    "// Code generated by frontend/Generate.lean. DO NOT EDIT.\npackage main\n\n" ++
    "const sessionCommand = " ++ (toJson tmux).compress ++ "\n" ++
    "const appsCommand = " ++ (toJson appsCommand).compress ++ "\n" ++
    "const rpcCommand = " ++ (toJson rpcCommand).compress ++ "\n" ++
    "const termType = " ++ (toJson termType).compress ++ "\n")
