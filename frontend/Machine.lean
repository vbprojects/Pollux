-- A scalar ABI keeps the browser controller freestanding. Secrets and buffers
-- live behind browser handles, never in the control state or generated tables.
set_option warningAsError true
namespace Relay

inductive Phase where
  | boot | blocked | fresh | enrolling | locked | opening | decrypting | ready
  | protecting | sealing | committing | loading | checking | verified | signing | signed | online
  deriving Repr, DecidableEq

inductive Profile where
  | empty | legacy | temporary | encrypted | edited
  deriving Repr, DecidableEq

inductive Event where
  | empty | legacy | ciphertext | unavailable | register | enrolled
  | unlock | keyReady | decrypted | save | sealed | saved | failure | edit | lock | idle
  | leave | invalidated | connect | ready | verified | challenge | assertion
  | connected | tool | result | rpc | request | output | input | resize | closed | detach | copy | forget
  deriving Repr, DecidableEq

inductive Cmd where
  | ignore | showForm | restoreLegacy | wipe | block | enroll | registered
  | reveal | openVault | decrypt | restore | protect | encrypt | persist | saved
  | failed | markEdited | launch | start | acceptHost | sign | submit
  | attach | runTool | showResult | receive | transmit | display | write | resize | disconnect | retryDiscovery | copy | forget
  deriving Repr, DecidableEq

inductive Control where
  | form | locked | credential | save | lock | connect | terminal
  | idleTimer | unlock | register | editing | mayCopy
  deriving Repr, DecidableEq

def stored (p : Profile) := p == .encrypted || p == .edited
def savable (p : Profile) := p == .legacy || p == .temporary || p == .edited
def session : Phase → Bool
  | .loading | .checking | .verified | .signing | .signed | .online => true
  | _ => false

-- UI availability and transition guards share predicates.
@[export relay_control]
def control (s : Phase) (p : Profile) : Control → Bool
  | .locked => s == .locked || s == .opening || s == .decrypting
  | .unlock => s == .locked
  | .form => s != .boot && s != .blocked && s != .locked && s != .opening && s != .decrypting && s != .online
  | .credential => p != .empty && s != .locked && s != .opening && s != .decrypting && s != .blocked
  | .register => s == .fresh || s == .ready
  | .editing => s == .fresh || s == .ready
  | .mayCopy => s == .ready
  | .save => s == .ready && savable p
  | .lock => stored p && s != .locked && s != .opening && s != .decrypting
  | .connect => s == .fresh || (s == .ready && p != .empty)
  | .idleTimer => stored p && s == .ready
  | .terminal => s == .online

def decideEvent (s : Phase) (p : Profile) (e : Event) : Cmd :=
  match e with
  | .forget => .forget
  | .invalidated => .wipe
  | .leave => if stored p then .wipe else .ignore
  | .idle => if control s p .idleTimer then .wipe else .ignore
  | .lock => if control s p .lock then .wipe else .ignore
  | .empty => if s == .boot then .showForm else .ignore
  | .legacy => if s == .boot then .restoreLegacy else .ignore
  | .ciphertext => if s == .boot then .wipe else .ignore
  | .unavailable => if s == .boot then .block else .ignore
  | .register => if s == .fresh then .enroll else if s == .ready then .reveal else .ignore
  | .enrolled => if s == .enrolling then .registered else .ignore
  | .unlock => if control s p .unlock then .openVault else .ignore
  | .keyReady => if s == .opening then .decrypt else if s == .protecting then .encrypt else .ignore
  | .decrypted => if s == .decrypting then .restore else .ignore
  | .save => if control s p .save then .protect else .ignore
  | .sealed => if s == .sealing then .persist else .ignore
  | .saved => if s == .committing then .saved else .ignore
  | .failure =>
    if s == .enrolling || s == .opening || s == .decrypting || s == .protecting || s == .sealing || s == .committing then .failed
    else if session s then (if p == .empty then .retryDiscovery else .disconnect) else .ignore
  | .edit => if s == .ready && stored p then .markEdited else .ignore
  | .connect => if control s p .connect then .launch else .ignore
  | .ready => if s == .loading then .start else .ignore
  | .verified => if s == .checking then .acceptHost else .ignore
  | .challenge => if s == .verified then .sign else .ignore
  | .assertion => if s == .signing then .submit else .ignore
  | .connected => if s == .signed then .attach else .ignore
  | .output => if s == .signed || s == .online then .display else .ignore
  | .tool => if s == .online then .runTool else .ignore
  | .result => if s == .online then .showResult else .ignore
  | .rpc => if s == .online then .receive else .ignore
  | .request => if s == .online then .transmit else .ignore
  | .input => if s == .online then .write else .ignore
  | .resize => if s == .online then .resize else .ignore
  | .closed | .detach => if session s then (if p == .empty then .retryDiscovery else .disconnect) else .ignore
  | .copy => if control s p .mayCopy then .copy else .ignore

@[export relay_command]
def command (s : Phase) (p : Profile) (e : Event) (current source : UInt32) : Cmd :=
  if current == source then decideEvent s p e else .ignore

@[export relay_phase]
def advance (s : Phase) : Cmd → Phase
  | .showForm | .retryDiscovery => .fresh
  | .block => .blocked
  | .wipe | .forget => .locked
  | .enroll => .enrolling
  | .openVault => .opening
  | .decrypt => .decrypting
  | .protect => .protecting
  | .encrypt => .sealing
  | .persist => .committing
  | .restoreLegacy | .registered | .restore | .saved | .disconnect => .ready
  | .failed => if s == .opening || s == .decrypting then .locked else if s == .enrolling then .fresh else .ready
  | .launch => .loading
  | .start => .checking
  | .acceptHost => .verified
  | .sign => .signing
  | .submit => .signed
  | .attach => .online
  | _ => s

@[export relay_profile]
def profileAfter (p : Profile) : Cmd → Profile
  | .restoreLegacy => .legacy
  | .wipe | .restore | .saved => .encrypted
  | .attach => if p == .empty then .temporary else p
  | .registered => .temporary
  | .markEdited => .edited
  | .forget => .empty
  | _ => p

@[export relay_rotate]
def rotate : Cmd → Bool
  | .enroll | .openVault | .protect | .launch | .disconnect | .retryDiscovery | .failed | .wipe | .forget => true
  | _ => false

-- Vault metadata and the browser extension result are checked before use.
@[export relay_metadata]
def metadata (id salt iv : UInt32) : Bool :=
  id > 0 && id ≤ 1023 && salt == 32 && iv == 12

@[export relay_prf]
def validPrf (sameId : Bool) (size : UInt32) : Bool := sameId && size == 32

@[export relay_font]
def fontSize (width : UInt32) : UInt32 := if width < 600 then 13 else 15

-- Only printable draft text may be pasted. Enter is a separate user action.
@[export relay_printable]
def printable (c : UInt32) : Bool :=
  c ≥ 32 && (c < 127 || c ≥ 160) && c != 8232 && c != 8233

theorem noDraftControls (c : UInt32) (h : printable c = true) :
    32 ≤ c ∧ (c < 127 ∨ 160 ≤ c) := by
  simp [printable] at h
  exact h.1.1

-- Source filters are checked before translating postMessage data into events.
@[export relay_worker]
def fromWorker : Event → Bool
  | .ready | .verified | .challenge | .connected | .result | .rpc | .output | .closed => true
  | _ => false

@[export relay_aside]
def publicKeyVisible (visible : Bool) : Cmd → Bool
  | .wipe | .forget | .launch => false
  | .registered => true
  | .reveal => !visible
  | _ => visible

-- SEC1 uncompressed P-256 point and a DNS RP ID. The single low length
-- byte in the generated SSH string suffix can represent every allowed ID.
@[export relay_point]
def pointOK (pointBytes firstByte hostBytes : UInt32) : Bool :=
  pointBytes == 65 && firstByte == 4 && hostBytes > 0 && hostBytes ≤ 253

@[export relay_record]
def recordOK (isVersion hasFields : Bool) (cipherBytes : UInt32) : Bool :=
  isVersion && hasFields && cipherBytes > 16 && cipherBytes ≤ 65536

theorem staleIgnored (s p e) (a b : UInt32) (h : a ≠ b) :
    command s p e a b = .ignore := by simp [command, h]

theorem prfGate (ok n) (h : validPrf ok n = true) : ok = true ∧ n = 32 := by
  simpa [validPrf] using h

theorem lockedOnly (p e) :
    decideEvent .locked p e = .ignore ∨ decideEvent .locked p e = .openVault ∨
    decideEvent .locked p e = .wipe ∨ decideEvent .locked p e = .forget := by
  cases e <;> cases p <;> decide

theorem signingGate (s p e) (h : decideEvent s p e = .sign) :
    s = .verified ∧ e = .challenge := by
  cases e <;> simp [decideEvent] at h <;> (repeat' split at h) <;> simp_all

theorem keyRequired (s p e) (h : decideEvent s p e = .encrypt ∨ decideEvent s p e = .decrypt) :
    e = .keyReady ∧ (s = .opening ∨ s = .protecting) := by
  cases e <;> simp [decideEvent] at h <;> (repeat' split at h) <;> simp_all

theorem restoreGate (s p e) (h : decideEvent s p e = .restore) :
    s = .decrypting ∧ e = .decrypted := by
  cases e <;> simp [decideEvent] at h <;> (repeat' split at h) <;> simp_all

theorem persistGate (s p e) (h : decideEvent s p e = .persist) :
    s = .sealing ∧ e = .sealed := by
  cases e <;> simp [decideEvent] at h <;> (repeat' split at h) <;> simp_all

-- Only v1 may use the SSH credential itself to unlock the profile.
@[export relay_identity]
def vaultIdentity (version : UInt32) (same : Bool) : Bool :=
  (version == 1 && same) || (version == 2 && !same)

theorem separatePasskey (same) (h : vaultIdentity 2 same = true) : same = false := by
  cases same <;> simp_all [vaultIdentity]

theorem lockClearsEdits (s p) :
    advance s .wipe = .locked ∧ profileAfter p .wipe = .encrypted := by
  exact ⟨rfl,rfl⟩
theorem toolGate (s p e) (h : decideEvent s p e = .runTool) :
    s = .online ∧ e = .tool := by
  cases e <;> simp [decideEvent] at h <;> (repeat' split at h) <;> simp_all

theorem rpcGate (s p e) (h : decideEvent s p e = .transmit) :
    s = .online ∧ e = .request := by
  cases e <;> simp [decideEvent] at h <;> (repeat' split at h) <;> simp_all

theorem terminalGate (s p e) (h : decideEvent s p e = .write) :
    s = .online ∧ e = .input := by
  cases e <;> simp [decideEvent] at h <;> (repeat' split at h) <;> simp_all

theorem verifiedBeforeChallenge (s p e)
    (h : advance s (decideEvent s p e) = .verified) (start : s ≠ .verified) :
    s = .checking ∧ e = .verified := by
  cases e <;> simp [decideEvent] at h <;> (repeat' split at h) <;> simp_all [advance]
  (repeat' split at h) <;> contradiction

theorem workerCannotStore (s p e) (hw : fromWorker e = true) :
    decideEvent s p e ≠ .persist ∧ decideEvent s p e ≠ .restore ∧
    decideEvent s p e ≠ .openVault ∧ decideEvent s p e ≠ .forget := by
  cases e <;> simp [fromWorker] at hw <;> simp [decideEvent] <;> (repeat' split) <;> simp

end Relay
