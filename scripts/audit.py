"""獨立核對：只用原始紀錄計算每個 session 的請求數和 token 數，不使用 core/ 的任何程式。

標準輸入：{"sessions": {"<session ID>": ["<檔案路徑>", ...]}, "sizes": {"<檔案路徑>": 位元組數}}
標準輸出：{"<session ID>": [請求數, 輸入, 快取讀取, 5 分鐘寫入, 1 小時寫入, 輸出]}
"""
import json
import sys


def usage_by_message(path, size):
    found = {}
    with open(path, "rb") as f:
        data = f.read(size)
    for raw in data.split(b"\n")[:-1]:
        if b'"assistant"' not in raw:
            continue
        try:
            row = json.loads(raw)
        except ValueError:
            continue
        if row.get("type") != "assistant":
            continue
        message = row["message"]
        usage = message.get("usage")
        if not usage or message["model"] == "<synthetic>":
            continue
        split = usage.get("cache_creation") or {}
        hour = split.get("ephemeral_1h_input_tokens", 0)
        found[message["id"]] = (
            usage["input_tokens"],
            usage["cache_read_input_tokens"],
            usage["cache_creation_input_tokens"] - hour,
            hour,
            usage["output_tokens"],
        )
    return found


job = json.load(sys.stdin)
result = {}
for session, paths in job["sessions"].items():
    rows = [tokens for path in paths for tokens in usage_by_message(path, job["sizes"][path]).values()]
    result[session] = [len(rows)] + [sum(column) for column in zip(*rows)] if rows else [0] * 6
json.dump(result, sys.stdout)
