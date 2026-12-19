# -*- coding: utf-8 -*-
"""摘自本工作区 00_SAIG工具 的 saig_client.py，保留比赛网关、模型白名单和敏感信息拦截。调用方负责确认订单允许上云，并且仅传递已脱敏文本。"""
import http.client
import json
import math
import os
import re
import ssl

DEFAULT_MODEL = "qwen4-max"
MODELS = (
    DEFAULT_MODEL, "qwen3.8-flash", "deepseek-v4.1-flash", "kimi-k2.7-code",
    "glm-5.4", "qwen3.8-max", "qwen3.7-plus", "deepseek-v4-pro",
    "deepseek-v4.1-flash-1214", "deepseek-v4.1-flash-1017", "kimi-k3.1-pro", "glm-5.3",
)
MAX_CHARS = 24000
_LIMIT = 4 * 1024 * 1024
_SECRET = re.compile(r"(?i)(?<![a-z0-9])sk-[a-z0-9_./+=-]{12,}|\bbearer\s+\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----")
_LOCAL = re.compile(
    r"(?:不(?:可|能|得|允许|可将)?|禁止|严禁|拒绝|不准|无需|不可将数据|不能将数据)"
    r".{0,12}?(?:上云|出境|出网|出本地|离开本地|联网|外传|外发|上传|外部模型|调用云|云端)"
    r"|(?:仅|只能|只准|只|必须|强制)(?:在)?(?:本地|内网|离线)|离线(?:模式|处理)|本地(?:限定|专用)"
    r"|local[-_ ]?only|no[-_ ]?cloud|offline[-_ ]?only|do not (?:send|upload|share)", re.I
)


class SaigError(Exception):
    """code 供调用方判断失败类型。异常消息不包含服务端原文和请求内容。"""
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def _credential(key):
    if key is None:
        key = os.environ.get("SAIG_API_KEY")
        if not key:
            try:
                from pathlib import Path
                import importlib.util
                tools = os.environ.get("T02_SAIG_TOOLS")
                if not tools or not Path(tools).is_absolute():
                    raise ValueError()
                spec = importlib.util.spec_from_file_location("saig_auth", Path(tools) / "saig_auth.py")
                auth = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(auth)
                key = auth.load_key()
            except Exception:
                key = None
    if not isinstance(key, str) or not re.fullmatch(r"sk-[A-Za-z0-9_.+/=-]{12,500}", key.strip()):
        raise SaigError("NO_KEY", "未配置有效的 SAIG 密钥，请在本机重新配置。")
    return key.strip()


def ask(text, *, order, allow_cloud=False, model=DEFAULT_MODEL, timeout=45, key=None):
    """单次请求，无自动重试。order='test' 时只准发送固定的连通性测试。"""
    if allow_cloud is not True:
        raise SaigError("CLOUD_DISABLED", "未允许云端处理，已停止请求。")
    if order == "test":
        if text != "只回复 SAIG OK":
            raise SaigError("INVALID_TEST", "测试仅接受固定的连通性消息。")
    else:
        number = str(order).strip().removeprefix("#") if type(order) in (str, int) else ""
        if not re.fullmatch(r"0?[1-9]|[12][0-9]|3[0-4]", number):
            raise SaigError("INVALID_ORDER", "请提供 1 至 34 的明确订单号。")
        if int(number) in (10, 27):
            raise SaigError("OFFLINE_ONLY", "该订单须在本地处理，已禁止模型请求。")
    if not isinstance(text, str) or not text.strip() or len(text) > MAX_CHARS:
        raise SaigError("INVALID_TEXT", "请输入 1 至 24000 字符的非空纯文本。")
    if _LOCAL.search(text):
        raise SaigError("OFFLINE_ONLY", "检测到本地处理限制，已停止请求。")
    if _SECRET.search(text):
        raise SaigError("SENSITIVE", "文本疑似包含密钥，已停止请求。")
    if model not in MODELS:
        raise SaigError("INVALID_MODEL", "模型不在支持列表内。")
    if type(timeout) not in (int, float) or not 0 < timeout <= 180:
        raise SaigError("INVALID_TIMEOUT", "超时秒数必须大于 0 且不超过 180。")
    key = _credential(key)
    if key in text:
        raise SaigError("SENSITIVE", "文本包含密钥，已停止请求。")
    body = json.dumps({"model": model, "messages": [{"role": "user", "content": text}]}).encode("utf-8")
    try:
        conn = http.client.HTTPSConnection("llm.markyin.com", timeout=timeout, context=ssl.create_default_context())
        try:
            conn.request("POST", "/v1/chat/completions", body=body, headers={
                "Authorization": "Bearer " + key, "Content-Type": "application/json; charset=utf-8"
            })
            resp = conn.getresponse()
            if resp.status != 200:
                hint = {401: "检查密钥是否有效。", 403: "核对比赛时段和分组授权。",
                        429: "等待前一请求结束并核对剩余额度。"}.get(resp.status, "请核对比赛服务状态。")
                raise SaigError("HTTP_" + str(resp.status), f"SAIG 返回 HTTP {resp.status}，{hint}")
            raw = resp.read(_LIMIT + 1)
        finally:
            conn.close()
    except TimeoutError:
        raise SaigError("TIMEOUT", "SAIG 请求超时，未自动重试。") from None
    except (OSError, http.client.HTTPException):
        raise SaigError("NETWORK", "无法连接 SAIG 服务，请核对网络。") from None
    try:
        if len(raw) > _LIMIT:
            raise ValueError()
        data = json.loads(raw)
        answer = data["choices"][0]["message"]["content"]
        if not isinstance(answer, str) or not answer.strip():
            raise ValueError()
    except (ValueError, KeyError, IndexError, TypeError, RecursionError):
        raise SaigError("BAD_RESPONSE", "SAIG 未返回可用文本。") from None
    stats = data.get("usage")
    usage = {k: stats[k] for k in ("prompt_tokens", "completion_tokens", "total_tokens")
             if isinstance(stats, dict) and type(stats.get(k)) is int and stats[k] >= 0}
    answer = _SECRET.sub("[已隐藏]", answer.strip().replace(key, "[已隐藏]"))
    rid = data.get("id")
    if not isinstance(rid, str) or not re.fullmatch(r"[a-zA-Z0-9_.:-]{4,140}", rid) or _SECRET.search(rid):
        rid = None
    return {"ok": True, "attempted": True, "text": answer, "model": model, "usage": usage, "requestId": rid}



if __name__ == "__main__":
    import sys
    try:
        req = json.loads(sys.stdin.read(65536))
        if req.get('order') not in (11,12,14,15):
            raise ValueError()
        result = ask(req['text'], order=req['order'], model=req['model'], allow_cloud=True, timeout=req['timeout'])
    except SaigError as exc:
        result = {"ok":False, "code":exc.code, "attempted":exc.code.startswith("HTTP_") or exc.code in ("NETWORK","TIMEOUT","BAD_RESPONSE")}
    except Exception:
        result = {"ok":False, "code":"BRIDGE_ERROR"}
    print(json.dumps(result, ensure_ascii=True))

