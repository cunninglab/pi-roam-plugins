"""Optional reference replay. Run with python3 -IB and a trusted checkout of microsoft/FreeHand."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()


repo = Path(sys.argv[1]).resolve()
revision = subprocess.check_output(["git", "-C", repo, "rev-parse", "HEAD"], text=True).strip()
if not revision.startswith("50ffa88") or subprocess.check_output(["git", "-C", repo, "status", "--porcelain"]):
    raise SystemExit("Expected the clean 0.1.5 Preview checkout at 50ffa88")
source = repo / "src/freehand"
sys.path.insert(0, str(source / "runtime"))
import agent


class Scripted(agent.Agent):
    def call_model(self):
        body = self.provider.body(self, False)
        assert [t["name"] for t in body["tools"]] == ["bash"]
        self.requests.append(compact(body))
        i = len(self.requests)
        if i == 4:
            self.applied = json.loads((self.h / "transcript.json").read_bytes())
            return {"output": [{"type": "message", "role": "assistant",
                                 "content": [{"type": "output_text", "text": "ok"}]}]}
        command, description = [
            ("printf 'EX';printf 'CESS'; printf '%32000s' | tr ' ' q", "Show the full test report"),
            ("printf TAIL", "Check the later output"),
            ('''python3 -I -c 'import os,json,pathlib
p=pathlib.Path(os.environ["FREEHAND_SESSION"])/"transcript.json"
x=json.loads(p.read_bytes())
x["items"][2]["output"]="[Model excerpt]\\nthree warnings"
p.write_text(json.dumps(x))' ''', "Shorten the first test report"),
        ][i-1]
        args = {"command": command, "description": description}
        return {"output": [{"type": "function_call", "name": "bash", "call_id": f"cmd{i}",
                             "arguments": compact(args).decode()}]}


with tempfile.TemporaryDirectory() as directory:
    path = Path(directory)
    os.environ.clear()
    os.environ.update(HOME=directory, PATH="/usr/bin:/bin", LANG="C.UTF-8")
    shutil.copyfile(source / "prompt.md", path / "prompt.md")
    a = Scripted(path)
    a.log_to_stderr = False
    a.cfg.update(workdir=directory, model="synthetic", pricing_per_token={"input": 1, "output": 1})
    a.load_prompt()
    a.requests = []
    a.items = [a.provider.user([{"type": "input_text", "text": "PIN" + "a" * 40000}])]
    a.save_transcript()
    assert a.run_turn() == ("done", "ok")
    assert a.meta["transcript_edits"] == 1 and a.meta["bash_calls"] == 3
    before, after = a.requests[2:]
    assert b"EXCESS" + b"q" * 32000 in before and b"EXCESS" not in after
    assert b"PIN" + b"a" * 40000 in after and b"TAIL" in after
    assert a.applied["items"][2]["output"] == "[Model excerpt]\nthree warnings"
    prefix = before.index(b"EXCESS")
    assert os.path.commonprefix([before, after]) == before[:prefix]
    print(json.dumps(dict(prefix=prefix, editTranscript=len(compact(a.applied)),
                          bodies=list(map(len, a.requests)), direct=1)))
