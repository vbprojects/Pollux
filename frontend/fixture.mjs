// Test-only stand-in for Codex's persistent Unix socket and SSH proxy.
import { createServer } from "node:http";
import { connect } from "node:net";
import { WebSocketServer } from "ws";
import assert from "node:assert/strict";
const socket = process.env.CODEX_HOME + "/relay.sock";
if (process.argv[2] === "proxy") {
  const proxy = connect(socket);
  process.stdin.pipe(proxy).pipe(process.stdout);
} else {
  const server = createServer();
  const wss = new WebSocketServer({ server });
  server.listen(socket);
  const threads = [
    "Polish mobile navigation",
    "Review the SSH bridge",
    "Add a dark theme",
    "Investigate flaky tests",
    "Document the release process",
  ].map((name, i) => ({
    name,
    id: String(i + 1),
    cwd: i % 2 ? "/home/me/relay" : "/home/me/studio",
    updatedAt: 1760200000 - 86400 * i,
    turns: [
      {
        items: [
          {
            type: "userMessage",
            id: "first",
            content: [
              {
                text: "How can we make the navigation easier to use on a phone?",
              },
            ],
          },
          {
            type: "agentMessage",
            id: "second",
            text: "The main issue is reachability. I’d move the frequent actions closer to the bottom edge and keep the header for navigation.\n\nI can update the layout and check the narrowest screen sizes.",
          },
        ],
      },
    ],
  }));
  let turn = 0;
  wss.on("connection", (ws) => {
    const send = (msg) => ws.send(JSON.stringify(msg));
    let thread;
    function event(method, p) {
      send({
        method,
        params: { threadId: thread.id, turnId: thread.turns.at(-1).id, ...p },
      });
    }
    function complete(status) {
      const t = thread.turns.at(-1);
      t.status = status;
      thread.status = { type: "idle" };
      event("turn/completed", { turn: t });
    }
    ws.on("message", (line) => {
      const { id, method, params, result } = JSON.parse(line);
      const reply = (value) => send({ id, result: value });
      switch (method) {
        case "initialize":
          reply({ userAgent: "fixture" });
          break;
        case "initialized":
          break;
        case "thread/list":
          reply({ data: threads, nextCursor: null });
          break;
        case "thread/read":
        case "thread/resume":
          thread = threads.find((t) => t.id === params.threadId);
          reply({ thread });
          break;
        case "thread/start":
          thread = {
            name: "New project",
            id: String(threads.length + 1),
            cwd: params.cwd,
            turns: [],
          };
          threads.unshift(thread);
          reply({ thread });
          break;
        case "turn/start": {
          thread = threads.find((t) => t.id === params.threadId);
          const text = params.input[0].text;
          const active = { id: String(++turn), status: "inProgress" };
          thread.status = { type: "active", activeFlags: [] };
          active.items = [
            { type: "userMessage", id: "q" + turn, content: params.input },
          ];
          thread.turns.push(active);
          reply({ turn: active });
          event("turn/started", { turn: active });
          event("item/completed", {
            item: {
              type: "userMessage",
              id: "q" + turn,
              content: params.input,
            },
          });
          for (const delta of ["Received ", "your message."])
            event("item/agentMessage/delta", { itemId: "a" + turn, delta });
          if (text === "stop test") break;
          if (text === "approval test") {
            thread.status.activeFlags = ["waitingOnApproval"];
            send({
              id: 700,
              method: "item/commandExecution/requestApproval",
              params: {
                threadId: thread.id,
                turnId: active.id,
                itemId: "cmd",
                command: "git status",
                cwd: thread.cwd,
              },
            });
            break;
          }
          complete("completed");
          break;
        }
        case "turn/interrupt":
          thread = threads.find((t) => t.id === params.threadId);
          assert.equal(params.turnId, thread.turns.at(-1).id);
          reply({});
          complete("interrupted");
          break;
        case undefined:
          thread = threads.find((t) => t.status?.activeFlags?.length);
          assert.equal(id, 700);
          assert.equal(result.decision, "decline");
          complete("completed");
          break;
        default:
          throw Error(method);
      }
    });
  });
}
