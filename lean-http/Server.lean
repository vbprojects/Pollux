import Std.Internal.UV.TCP
import Std.Internal.UV.Timer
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

def validHost (s : String) : Bool :=
  s == s!"localhost:{port}" || s == s!"127.0.0.1:{port}"

abbrev Fields := List (String × String)

def hosts (fs : Fields) : List String :=
  (fs.filter (fun f => f.1 == "host")).map Prod.snd

def allowed (fs : Fields) : Bool :=
  (match hosts fs with | [h] => validHost h | _ => false) &&
  fs.all fun f => f.1 != "content-length" && f.1 != "transfer-encoding"

theorem admittedHeaders (fs : Fields) (h : allowed fs = true) :
    (∃ s, hosts fs = [s] ∧ validHost s = true) ∧
    ∀ f ∈ fs, f.1 ≠ "content-length" ∧ f.1 ≠ "transfer-encoding" := by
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

def route (r : Request) : Action :=
  if !allowed r.fields then .reject "400 Bad Request"
  else if r.method != "GET" && r.method != "HEAD" then .reject "405 Method Not Allowed"
  else if r.path = "/health" then .health (r.method == "HEAD")
  else if r.path = "/ssh" then .reject "501 Not Implemented"
  else match resolve r.path with
    | some a => .file (r.method == "HEAD") a
    | none => .reject "404 Not Found"

theorem fileGate (r : Request) (a : Asset) (head : Bool)
    (h : route r = .file head a) :
    allowed r.fields = true ∧ (r.method = "GET" ∨ r.method = "HEAD") ∧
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
def dispatch (data : ByteArray) : Action :=
  if data.size > 8192 then .reject "431 Request Header Fields Too Large"
  else match parse data with
    | none => .reject "400 Bad Request"
    | some r => route r

theorem dispatchSafe (data : ByteArray) (head : Bool) (a : Asset)
    (h : dispatch data = .file head a) :
    data.size ≤ 8192 ∧ a ∈ assets ∧ safeName a.file = true ∧
    ∃ r, parse data = some r ∧ allowed r.fields = true ∧
      (r.method = "GET" ∨ r.method = "HEAD") ∧ head = (r.method == "HEAD") ∧
      (if r.path = "/" then "/index.html" else r.path) = "/" ++ a.file := by
  unfold dispatch at h
  split at h <;> try contradiction
  split at h <;> try contradiction
  rename_i bound r parsed
  obtain ⟨allowedFields, meth, methodHead, resolved, safe⟩ := fileGate r a head h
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

def readRequest (c : TCP.Socket) : IO Action := do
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
        return dispatch data
    return .reject "431 Request Header Fields Too Large"
  finally timer.stop

def main : IO Unit := do
  let server ← TCP.Socket.new
  server.bind (.v4 ⟨.ofParts 127 0 0 1, port⟩)
  server.listen 16
  repeat
    let some (.ok client) := (← server.accept).result?.get | throw (IO.userError "accept failed")
    try
      respond client (← readRequest client)
    catch _ => pure ()
    finally client.close
