// Stdio protocol fixture used only by the temporary SSH test account.
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
const send = (msg) => console.log(JSON.stringify(msg));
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
let thread,
  turn = 0;
function event(method, p) {
  send({ method, params: { threadId: thread.id, turnId: String(turn), ...p } });
}
function complete(status) {
  event("turn/completed", { turn: { id: String(turn), status } });
}
for await (const line of createInterface({ input: process.stdin })) {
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
      thread = { name: "New project", id: "six", cwd: params.cwd, turns: [] };
      threads.unshift(thread);
      reply({ thread });
      break;
    case "turn/start": {
      assert.equal(params.threadId, thread.id);
      const text = params.input[0].text;
      const active = { id: String(++turn), status: "inProgress" };
      reply({ turn: active });
      event("turn/started", { turn: active });
      event("item/completed", {
        item: { type: "userMessage", id: "q" + turn, content: params.input },
      });
      for (const delta of ["Received ", "your message."])
        event("item/agentMessage/delta", { itemId: "a" + turn, delta });
      if (text === "stop test") break;
      if (text === "approval test") {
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
      assert.equal(params.turnId, String(turn));
      reply({});
      complete("interrupted");
      break;
    case undefined:
      assert.equal(id, 700);
      assert.equal(result.decision, "decline");
      complete("completed");
      break;
    default:
      throw Error(method);
  }
}
