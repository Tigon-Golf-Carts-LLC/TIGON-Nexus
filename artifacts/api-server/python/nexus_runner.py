"""NEXUS adapter for the unmodified, user-supplied OpenJarvis SimpleAgent.

Only the message bridge is enabled. No shell, filesystem, network or autonomous
tools are exposed. The Node API owns inference, authentication and approvals.
The Apache-2.0 source and license remain in the original uploaded archive.
"""
import json
import pathlib
import sys

root = pathlib.Path(__file__).resolve().parents[3]
archive = root / "attached_assets/OpenJarvis-main_1791383714289.zip"
sys.path.insert(0, str(archive) + "/OpenJarvis-main/src")

from openjarvis.agents.simple import SimpleAgent


class NexusEngine:
    engine_id = "nexus-managed"

    def generate(self, messages, **kwargs):
        print(json.dumps({
            "type": "generate",
            "messages": [{"role": m.role.value, "content": m.content} for m in messages],
        }), flush=True)
        response = json.loads(sys.stdin.readline())
        if "error" in response:
            raise RuntimeError("NEXUS inference failed")
        return {"content": response["content"]}


if __name__ == "__main__":
    if "--check" in sys.argv:
        print(json.dumps({"engine": "OpenJarvis", "agent": "simple", "ready": True}))
    else:
        request = json.loads(sys.stdin.readline())
        agent = SimpleAgent(NexusEngine(), model="nexus-managed", temperature=0.3, max_tokens=3000)
        result = agent.run(request["prompt"])
        print(json.dumps({"type": "result", "content": result.content}), flush=True)
