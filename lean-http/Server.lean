import Std.Internal.UV.TCP
import Std.Internal.UV.Timer
import Std.Sync.Mutex
set_option warningAsError true

open Std.Internal.UV

def port : UInt16 := 8791

structure Asset where
  file : String
  mime : String

def assets : List Asset := [
  ⟨"index.html", "text/html"⟩, ⟨"app.js", "text/javascript"⟩,
  ⟨"worker.js", "text/javascript"⟩, ⟨"wasm_exec.js", "text/javascript"⟩,
  ⟨"app.css", "text/css"⟩, ⟨"style.css", "text/css"⟩,
  ⟨"icon.png", "image/png"⟩, ⟨"small.png", "image/png"⟩,
  ⟨"manifest.webmanifest", "application/manifest+json"⟩,
  ⟨"ssh.wasm", "application/wasm"⟩]

def safeName (s : String) : Bool :=
  s != "" && s.toList.head? != some '.' &&
  s.toList.all (fun c => c.isAlphanum || "._-".toList.contains c)

theorem namesSafe : ∀ a ∈ assets, safeName a.file = true := by decide

def resolve (path : String) : Option Asset :=
  assets.find? fun a => (if path = "/" then "/index.html" else path) == "/" ++ a.file

theorem resolvedOnly (p : String) (a : Asset) (h : resolve p = some a) :
    a ∈ assets ∧ safeName a.file = true ∧
    (if p = "/" then "/index.html" else p) = "/" ++ a.file := by
  unfold resolve at h
  have mem := List.mem_of_find?_eq_some h
  have matched := List.find?_some h
  exact ⟨mem, namesSafe a mem, eq_of_beq matched⟩

structure Site where
  host : String
  origin : String
  sshPort : UInt16

def validHost (site : Site) (s : String) : Bool :=
  s == site.host || (site.host == "localhost:8791" && s == "127.0.0.1:8791")

abbrev Fields := List (String × String)

def hosts (fs : Fields) : List String :=
  (fs.filter (fun f => f.1 == "host")).map Prod.snd

def allowed (site : Site) (fs : Fields) : Bool :=
  (match hosts fs with | [h] => validHost site h | _ => false) &&
  fs.all fun f => f.1 != "content-length" && f.1 != "transfer-encoding" && f.1 != "tailscale-funnel-request"

theorem admittedHeaders (site : Site) (fs : Fields) (h : allowed site fs = true) :
    (∃ s, hosts fs = [s] ∧ validHost site s = true) ∧
    ∀ f ∈ fs, (f.1 ≠ "content-length" ∧ f.1 ≠ "transfer-encoding") ∧ f.1 ≠ "tailscale-funnel-request" := by
  unfold allowed at h
  obtain ⟨hh, hf⟩ := Bool.and_eq_true _ _ |>.mp h
  constructor
  · split at hh
    · exact ⟨_, by assumption, hh⟩
    · contradiction
  · simpa using hf

def field (line : String) : Option (String × String) := do
  let name := (line.takeWhile (· != ':')).toString
  guard (!name.isEmpty && name.length < line.length)
  guard (name.toList.all (fun c => c.isAlphanum || c == '-'))
  return (name.toLower, (line.drop (name.length + 1)).trimAscii.toString)

structure Request where
  method : String
  path : String
  fields : Fields

def parse (bytes : ByteArray) : Option Request := do
  let text ← String.fromUTF8? bytes
  guard (text.endsWith "\r\n\r\n")
  let first :: rest := (text.dropEnd 4).toString.splitOn "\r\n" | none
  guard ((first :: rest).all fun l => l.toList.all fun c => 32 ≤ c.toNat && c.toNat ≤ 126)
  let [m, p, "HTTP/1.1"] := first.splitOn " " | none
  guard (!m.isEmpty && p.startsWith "/")
  return ⟨m, p, ← rest.mapM field⟩

inductive Action where
  | reject (status : String)
  | health (head : Bool)
  | file (head : Bool) (asset : Asset)

def route (site : Site) (r : Request) : Action :=
  if !allowed site r.fields then .reject "400 Bad Request"
  else if r.method != "GET" && r.method != "HEAD" then .reject "405 Method Not Allowed"
  else if r.path = "/health" then .health (r.method == "HEAD")
  else if r.path = "/ssh" then .reject "400 Bad Request"
  else match resolve r.path with
    | some a => .file (r.method == "HEAD") a
    | none => .reject "404 Not Found"

theorem fileGate (site : Site) (r : Request) (a : Asset) (head : Bool)
    (h : route site r = .file head a) :
    allowed site r.fields = true ∧ (r.method = "GET" ∨ r.method = "HEAD") ∧
    head = (r.method == "HEAD") ∧ resolve r.path = some a ∧ safeName a.file = true := by
  unfold route at h
  split at h <;> try contradiction
  split at h <;> try contradiction
  split at h <;> try contradiction
  split at h <;> try contradiction
  split at h <;> try contradiction
  cases h
  rename_i ha hm _ _ _ hr
  refine ⟨by simpa using ha, ?_, rfl, hr, (resolvedOnly _ _ hr).2.1⟩
  by_cases he : r.method = "GET"
  · exact .inl he
  · right; simpa [he] using hm

-- This is the only path from network bytes to a file action.
def dispatch (site : Site) (data : ByteArray) : Action :=
  if data.size > 8192 then .reject "431 Request Header Fields Too Large"
  else match parse data with
    | none => .reject "400 Bad Request"
    | some r => route site r

theorem dispatchSafe (site : Site) (data : ByteArray) (head : Bool) (a : Asset)
    (h : dispatch site data = .file head a) :
    data.size ≤ 8192 ∧ a ∈ assets ∧ safeName a.file = true ∧
    ∃ r, parse data = some r ∧ allowed site r.fields = true ∧
      (r.method = "GET" ∨ r.method = "HEAD") ∧ head = (r.method == "HEAD") ∧
      (if r.path = "/" then "/index.html" else r.path) = "/" ++ a.file := by
  unfold dispatch at h
  split at h <;> try contradiction
  split at h <;> try contradiction
  rename_i bound r parsed
  obtain ⟨allowedFields, meth, methodHead, resolved, safe⟩ := fileGate site r a head h
  obtain ⟨member, _, exactPath⟩ := resolvedOnly _ _ resolved
  exact ⟨by omega, member, safe, r, parsed, allowedFields, meth, methodHead, exactPath⟩

def room (n : Nat) := min 1024 (8192 - n)

theorem readBound (n : Nat) (h : n < 8192) :
    0 < room n ∧ room n ≤ 1024 ∧ n + room n ≤ 8192 := by
  unfold room
  omega

theorem chunkBound (buf part : ByteArray) (h : buf.size < 8192)
    (lo : 0 < part.size) (hi : part.size ≤ room buf.size) :
    buf.size < (buf ++ part).size ∧ (buf ++ part).size ≤ 8192 := by
  have hb := (readBound _ h).2.2
  simp only [ByteArray.size_append]
  omega

def payload (head : Bool) (body : ByteArray) :=
  if head then ByteArray.empty else body

theorem headEmpty (body : ByteArray) : payload true body = ByteArray.empty := rfl
theorem getExact (body : ByteArray) : payload false body = body := rfl

def withDeadline {α : Type} (task : IO.Promise (Except IO.Error α)) (alarm : IO.Promise Unit) : IO α := do
  let timeout : Task (Except IO.Error α) :=
    Task.map (fun _ => .error (IO.userError "deadline")) alarm.result?
  match ← IO.waitAny [task.resultD (.error (IO.userError "cancelled")), timeout] with
  | .error e => throw e
  | .ok result => return result

def reply (c : TCP.Socket) (status mime : String) (body : ByteArray) (head : Bool) : IO Unit := do
  let extra := if status == "405 Method Not Allowed" then "Allow: GET, HEAD\r\n" else ""
  let headers := s!"HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {body.size}\r\n" ++
    "Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" ++
    "Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " ++
    "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'\r\n" ++
    extra ++ "\r\n"
  let timer ← Timer.mk 3000 false
  try
    let alarm ← timer.next
    withDeadline (← c.send #[headers.toUTF8]) alarm
    let data := payload head body
    if data.size > 0 then withDeadline (← c.send #[data]) alarm
  finally timer.stop

def respond (c : TCP.Socket) : Action → IO Unit
  | .reject status => reply c status "text/plain" .empty true
  | .health head => reply c "200 OK" "application/json" "{\"status\":\"ok\"}\n".toUTF8 head
  | .file head a => do
    let data ← try IO.FS.readBinFile ("public/" ++ a.file)
      catch _ => return ← reply c "500 Internal Server Error" "text/plain" .empty true
    reply c "200 OK" a.mime data head

def readRequest (c : TCP.Socket) : IO ByteArray := do
  let timer ← Timer.mk 3000 false
  try
    let alarm ← timer.next
    let mut data := ByteArray.empty
    while data.size < 8192 do
      let maxRead := room data.size
      let some part ← withDeadline (← c.recv? maxRead.toUInt64) alarm
        | throw (IO.userError "EOF")
      if part.size = 0 || part.size > maxRead then throw (IO.userError "invalid read")
      data := data ++ part
      if (data.extract (data.size - 4) data.size).data == "\r\n\r\n".toUTF8.data then
        return data
    return data
  finally timer.stop

@[extern "relay_accept_key"]
opaque acceptKey (key : @& String) : String

def values (fs : Fields) (name : String) :=
  (fs.filter (fun f => f.1 == name)).map Prod.snd

-- Canonical base64 for exactly 16 bytes, including zero padding bits.
def validKey (k : String) : Bool :=
  k.length == 24 && k.endsWith "==" &&
  (k.toList.take 21).all (fun c => c.isAlphanum || c == '+' || c == '/') &&
  "AQgw".toList.contains (k.toList[21]?.getD ' ')

def connectionUpgrade (s : String) : Bool :=
  (s.splitOn ",").any (fun t => t.trimAscii.toString.toLower == "upgrade")

def upgrade (site : Site) (r : Request) : Option String :=
  let v := values r.fields
  if r.method = "GET" ∧ r.path = "/ssh" ∧ allowed site r.fields = true ∧
     hosts r.fields = [site.host] ∧ v "origin" = [site.origin] ∧
     v "sec-websocket-version" = ["13"] ∧
     (v "upgrade").map String.toLower = ["websocket"] ∧
     (v "connection").any connectionUpgrade = true then
    match v "sec-websocket-key" with
    | [k] => if validKey k then some k else none
    | _ => none
  else none

theorem upgradeGate (site : Site) (r : Request) (k : String)
    (h : upgrade site r = some k) :
    r.method = "GET" ∧ r.path = "/ssh" ∧ allowed site r.fields = true ∧
    hosts r.fields = [site.host] ∧ values r.fields "origin" = [site.origin] ∧
    values r.fields "sec-websocket-version" = ["13"] ∧
    values r.fields "sec-websocket-key" = [k] ∧ validKey k = true := by
  unfold upgrade at h
  dsimp only at h
  split at h <;> try contradiction
  rename_i gate
  obtain ⟨m,p,a,host,o,v,_⟩ := gate
  split at h <;> try contradiction
  split at h <;> try contradiction
  cases h
  exact ⟨m,p,a,host,o,v,by assumption,by assumption⟩

def upgradeFrom (site : Site) (data : ByteArray) : Option String :=
  if data.size ≤ 8192 then (parse data).bind (upgrade site) else none

theorem tunnelGate (site : Site) (data : ByteArray) (key : String)
    (h : upgradeFrom site data = some key) :
    data.size ≤ 8192 ∧ ∃ r, parse data = some r ∧
      r.method = "GET" ∧ r.path = "/ssh" ∧ allowed site r.fields = true ∧
      hosts r.fields = [site.host] ∧ values r.fields "origin" = [site.origin] ∧
      values r.fields "sec-websocket-version" = ["13"] ∧
      values r.fields "sec-websocket-key" = [key] ∧ validKey key = true := by
  unfold upgradeFrom at h
  split at h <;> try contradiction
  obtain ⟨r, parsed, gate⟩ := Option.bind_eq_some_iff.mp h
  exact ⟨by assumption, r, parsed, upgradeGate site r key gate⟩

def target (site : Site) : Std.Net.SocketAddress :=
  .v4 ⟨.ofParts 127 0 0 1, site.sshPort⟩

theorem sameTarget (a b : Site) (h : a.sshPort = b.sshPort) : target a = target b := by
  simp [target, h]

def maxMessage : Nat := 1048576

def fits (used n : Nat) : Bool := decide (used + n ≤ maxMessage)

theorem messageBound (pending part : ByteArray) (h : fits pending.size part.size = true) :
    (pending ++ part).size ≤ 1048576 := by
  simp only [ByteArray.size_append]
  exact of_decide_eq_true h

def maskByte (b mask : UInt8) := b ^^^ mask

theorem maskRoundTrip (b m : UInt8) : maskByte (maskByte b m) m = b := by
  simp [maskByte, UInt8.xor_assoc]

def unmask (data key : ByteArray) : ByteArray := Id.run do
  let mut out := ByteArray.emptyWithCapacity data.size
  for i in [:data.size] do
    out := out.push (maskByte data[i]! key[i % 4]!)
  return out

def awaitIO {α : Type} (task : IO.Promise (Except IO.Error α)) : IO α := do
  match ← IO.wait task.result? with
  | some (.ok x) => return x
  | some (.error e) => throw e
  | none => throw (IO.userError "cancelled")

def sendBuffers (c : TCP.Socket) (buffers : Array ByteArray) : IO Unit := do
  let timer ← Timer.mk 15000 false
  try
    let alarm ← timer.next
    withDeadline (← c.send buffers) alarm
  finally timer.stop

-- Server writes are single vectored sends, including control frames.
def sendFrame (c : TCP.Socket) (opcode : UInt8) (data : ByteArray) : IO Unit := do
  let n := data.size
  if n > 65535 then throw (IO.userError "outbound frame too large")
  let first := opcode ||| 128
  let header : ByteArray := if n < 126 then ⟨#[first, n.toUInt8]⟩
    else ⟨#[first, 126, (n / 256).toUInt8, n.toUInt8]⟩
  sendBuffers c #[header, data]

def exactBytes (c : TCP.Socket) (alarm : IO.Promise Unit) (n : Nat) : IO ByteArray := do
  let mut data := ByteArray.emptyWithCapacity n
  while data.size < n do
    let len := min 65536 (n - data.size)
    let some part ← withDeadline (← c.recv? len.toUInt64) alarm
      | throw (IO.userError "EOF")
    if part.size = 0 || part.size > len then throw (IO.userError "invalid read")
    data := data ++ part
  return data

structure Frame where
  fin : Bool
  opcode : UInt8
  data : ByteArray

def failFrame {α : Type} (c : TCP.Socket) (code : Nat := 1002) : IO α := do
  sendFrame c 8 ⟨#[(code / 256).toUInt8, code.toUInt8]⟩
  throw (IO.userError "invalid WebSocket frame")

-- Wait indefinitely between frames. Once the first byte arrives, bound
-- the remaining time and check the declared size before allocating.
def readFrame (c : TCP.Socket) (used : Nat) : IO Frame := do
  let some first ← awaitIO (← c.recv? 1) | throw (IO.userError "EOF")
  if first.size != 1 then throw (IO.userError "empty read")
  let timer ← Timer.mk 15000 false
  try
    let alarm ← timer.next
    let read := exactBytes c alarm
    let a := first[0]!
    let b := (← read 1)[0]!
    let fin := a ≥ 128
    let op := a &&& 15
    if (a &&& 112) != 0 || b < 128 then return ← failFrame c
    if op == 1 then return ← failFrame c 1003
    if ![0,2,8,9,10].contains op then return ← failFrame c
    let tag := (b &&& 127).toNat
    if op ≥ 8 && (!fin || tag > 125) then return ← failFrame c
    let mut n := tag
    if tag ≥ 126 then
      let ext ← read (if tag = 126 then 2 else 8)
      n := 0
      for byte in ext do n := n * 256 + byte.toNat
      if n < 126 || (tag == 127 && n < 65536) then return ← failFrame c
    if op < 8 && !fits used n then return ← failFrame c 1009
    let key ← read 4
    let body ← read n
    return ⟨fin, op, unmask body key⟩
  finally timer.stop

def fromBrowser (ws ssh : TCP.Socket) : IO Unit := do
  let mut pending := ByteArray.empty
  let mut fragmented := false
  repeat
    let f ← readFrame ws pending.size
    match f.opcode with
    | 8 =>
      if f.data.size == 1 then return ← failFrame ws
      sendFrame ws 8 .empty
      return
    | 9 => sendFrame ws 10 f.data
    | 10 => pure ()
    | _ =>
      if (f.opcode == 0) != fragmented then return ← failFrame ws
      if !fits pending.size f.data.size then return ← failFrame ws 1009
      pending := pending ++ f.data
      fragmented := !f.fin
      if f.fin then
        if pending.size > 0 then sendBuffers ssh #[pending]
        pending := .empty

def fromDesktop (ws ssh : TCP.Socket) : IO Unit := do
  repeat
    let some bytes ← awaitIO (← ssh.recv? 32768) | return
    if bytes.size == 0 then return
    sendFrame ws 2 bytes

-- The only outbound socket requires evidence from the actual request.
def tunnel (site : Site) (ws : TCP.Socket) (data : ByteArray) (key : String)
    (_approved : upgradeFrom site data = some key) : IO Unit := do
  let answer := acceptKey key
  if answer.length != 28 then throw (IO.userError "handshake unavailable")
  let ssh ← TCP.Socket.new
  try
    let timer ← Timer.mk 3000 false
    try
      let alarm ← timer.next
      withDeadline (← ssh.connect (target site)) alarm
    catch _ =>
      return ← reply ws "502 Bad Gateway" "text/plain" .empty true
    finally timer.stop
    let handshake := "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" ++
      s!"Sec-WebSocket-Accept: {answer}\r\n\r\n"
    sendBuffers ws #[handshake.toUTF8]
    let up ← IO.asTask (fromBrowser ws ssh) .dedicated
    let down ← IO.asTask (fromDesktop ws ssh) .dedicated
    let _ ← IO.waitAny [up, down]
    -- Closing both sockets wakes the other pump even on a half-open peer.
    ssh.close
    ws.close
    let _ ← IO.wait up
    let _ ← IO.wait down
  finally ssh.close

def serve (site : Site) (c : TCP.Socket) : IO Unit := do
  let data ← readRequest c
  if data.size > 8192 then return ← respond c (.reject "431 Request Header Fields Too Large")
  match h : upgradeFrom site data with
  | some key => tunnel site c data key h
  | none =>
    if data.size == 8192 && (data.extract 8188 8192).data != "\r\n\r\n".toUTF8.data then
      respond c (.reject "431 Request Header Fields Too Large")
    else respond c (dispatch site data)

def loadSite : IO Site := do
  let raw := (← IO.getEnv "SSH_PORT").getD "22"
  let some n := raw.toNat? | throw (IO.userError "invalid SSH_PORT")
  if n = 0 || n > 65535 || n = port.toNat then throw (IO.userError "invalid SSH_PORT")
  let some host ← IO.getEnv "RELAY_HOST" | return ⟨"localhost:8791", "http://localhost:8791", n.toUInt16⟩
  if host.isEmpty || !host.toList.all (fun c => c.isAlphanum || c == '-' || c == '.') then
    throw (IO.userError "RELAY_HOST must be a DNS hostname without scheme, path or port")
  let ui := (← IO.getEnv "RELAY_UI_HOST").getD host
  if ui.isEmpty || !ui.toList.all (fun c => c.isAlphanum || c == '-' || c == '.') then
    throw (IO.userError "RELAY_UI_HOST must be a DNS hostname without scheme, path or port")
  return ⟨host, "https://" ++ ui, n.toUInt16⟩

def reserve (n : Nat) : Option Nat := if n < 8 then some (n+1) else none

theorem capacity (n m : Nat) (h : reserve n = some m) : m = n+1 ∧ m ≤ 8 := by
  unfold reserve at h
  split at h <;> try contradiction
  cases h
  omega

def main : IO Unit := do
  let site ← loadSite
  let server ← TCP.Socket.new
  server.bind (.v4 ⟨.ofParts 127 0 0 1, port⟩)
  server.listen 16
  let active ← Std.Mutex.new (0 : Nat)
  IO.println s!"Relay listening on 127.0.0.1:{port} for {site.origin}"
  (← IO.getStdout).flush
  repeat
    let some (.ok client) := (← server.accept).result?.get | throw (IO.userError "accept failed")
    let admitted ← active.atomically do
      let some n := reserve (← get) | return false
      set n
      return true
    if !admitted then
      client.close
    else
      let _ ← IO.asTask (prio := .dedicated) do
        try serve site client
        catch _ => pure ()
        finally
          try client.close
          finally active.atomically do modify (· - 1)
      pure ()
