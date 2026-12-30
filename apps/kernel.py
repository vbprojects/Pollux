import json
import sys
import time
from jupyter_client import KernelManager
from jupyter_client.kernelspec import KernelSpecManager


def execute(name, code):
    manager = KernelManager(kernel_name=name)
    manager.start_kernel(stdout=sys.stderr, stderr=sys.stderr)
    try:
        client = manager.client()
        client.start_channels()
        try:
            client.wait_for_ready(timeout=8)
            ident = client.execute(code, allow_stdin=False)
            end = time.monotonic() + 12
            output = []
            size = 0
            while True:
                remaining = end - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError
                msg = client.get_iopub_msg(timeout=remaining)
                if msg["parent_header"].get("msg_id") != ident:
                    continue
                content = msg["content"]
                kind = msg["msg_type"]
                if kind == "status" and content["execution_state"] == "idle":
                    return "".join(output)
                text = ""
                if kind == "stream":
                    text = content["text"]
                elif kind in ("execute_result", "display_data"):
                    text = content["data"].get("text/plain", "") + "\n"
                elif kind == "error":
                    text = content["ename"] + ": " + content["evalue"]
                size += len(text)
                if size > 65536:
                    return "".join(output) + "\n[Output truncated]"
                output.append(text)
        finally:
            client.stop_channels()
    finally:
        manager.shutdown_kernel(now=True)


request = json.load(sys.stdin)
names = sorted(KernelSpecManager().find_kernel_specs())
if request["Action"] == "kernel.list":
    print(json.dumps(names))
elif request["Target"] in names:
    print(json.dumps(execute(request["Target"], request["Text"])))
else:
    print(json.dumps({"error": "Kernel unavailable. Refresh the list."}))
