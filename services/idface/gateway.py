"""Leitor de bancada iDFace. Somente conexões de saída. Python 3.10+."""
import hashlib
import hmac
import http.client
import json
import os
import re
import ssl
import time
import uuid
from urllib.parse import quote, urlsplit

LIMIT = 100
ROUTE = "/api/integrations/idface/pilot/events"


def post(origin, path, body, headers, context):
    url = urlsplit(origin)
    if (url.scheme != "https" or url.username is not None or not url.hostname
            or url.path not in ("", "/") or url.query or url.fragment):
        raise ValueError("origem inválida")
    conn = http.client.HTTPSConnection(url.hostname, url.port, timeout=10, context=context)
    try:
        conn.request("POST", path, body, {"Content-Type": "application/json", **headers})
        response = conn.getresponse()
        data = response.read(262145)
        if response.status != 200 or len(data) > 262144:
            raise ValueError("resposta inválida")
        parsed = json.loads(data)
        if not isinstance(parsed, dict) or "error" in parsed:
            raise ValueError("falha na consulta")
        return parsed
    finally:
        conn.close()


def number(value):
    if not re.fullmatch(r"[1-9][0-9]{0,18}", str(value)) or int(value) > 2**63-1:
        raise ValueError("identificador inválido")
    return str(value)


class Reader:
    def __init__(self, env):
        self.env = env
        self.session = None
        self.tls = ssl.create_default_context(cafile=env.get("IDFACE_CA_FILE"))

    def call(self, method, params):
        if not self.session:
            result = post(self.env["IDFACE_ORIGIN"], "/login.fcgi",
                          json.dumps(dict(login=self.env["IDFACE_LOGIN"],
                                          password=self.env["IDFACE_PASSWORD"])).encode(), {}, self.tls)
            if not isinstance(result.get("session"), str) or not result["session"]:
                raise ValueError("sessão inválida")
            self.session = result["session"]
        try:
            return post(self.env["IDFACE_ORIGIN"], f"/{method}.fcgi?session={quote(self.session, safe='')}",
                        json.dumps(params).encode(), {}, self.tls)
        except Exception:
            self.session = None
            raise


class Gateway:
    def __init__(self, env):
        self.reader = Reader(env)
        self.device = str(uuid.UUID(env["ATTENDANCE_DEVICE"]))
        self.key = bytes.fromhex(env["ATTENDANCE_HMAC_HEX"])
        if len(self.key) != 32:
            raise ValueError("chave inválida")
        self.elos = env["ELOS_ORIGIN"]
        self.tls = ssl.create_default_context(cafile=env.get("ELOS_CA_FILE"))
        self.profile = dict(serial=env["IDFACE_SERIAL"], firmware=env["IDFACE_FIRMWARE"],
                            hardwareId=number(env["IDFACE_ID"]))

    def send(self, **fields):
        body = json.dumps({**self.profile, **fields}, separators=(",", ":")).encode()
        stamp, nonce = str(int(time.time())), str(uuid.uuid4())
        prefix = f"clock-v1\n{self.device}\n{stamp}\n{nonce}\n".encode()
        signature = hmac.new(self.key, prefix + body, hashlib.sha256).hexdigest()
        return post(self.elos, ROUTE, body, {
            "X-Clock-Time": stamp, "X-Clock-Nonce": nonce, "X-Clock-Signature": signature,
        }, self.tls)

    def cycle(self):
        cursor = self.send(kind="seek")["cursor"]
        if cursor != "0":
            number(cursor)
        info = self.reader.call("system_information", {})
        config = self.reader.call("get_configuration", {
            "general": ["attendance_mode"], "identifier": ["log_type"]})
        if (info["serial"] != self.profile["serial"] or info["version"] != self.profile["firmware"]
                or number(info["device_id"]) != self.profile["hardwareId"]
                or str(config["general"]["attendance_mode"]) != "1"
                or str(config["identifier"]["log_type"]) != "0"):
            return self.send(kind="fault", cursor=cursor, reason="profile")
        # Perfil Unix UTC. Não tentar ajustar um fuso incompatível silenciosamente.
        if abs(int(info["time"]) - time.time()) > 120:
            return self.send(kind="fault", cursor=cursor, reason="clock")

        # Releitura inclusiva do último ID confirmado. O relógio mantém o histórico
        # durante a desconexão. Não se apagam logs nem se avança o cursor localmente.
        data = self.reader.call("load_objects", {
            "object": "access_logs", "fields": ["id", "user_id", "time", "event", "device_id", "log_type_id"],
            "where": {"access_logs": {"id": {">=": max(1, int(cursor))}, "event": 7}},
            "order": ["ascending", "id"], "limit": LIMIT})
        logs = data["access_logs"]
        if not isinstance(logs, list) or len(logs) > LIMIT:
            raise ValueError("lote inválido")
        rows = []
        for log in logs:
            if (number(log["device_id"]) != self.profile["hardwareId"]
                    or str(log["event"]) != "7" or str(log["log_type_id"]) != "-1"):
                return self.send(kind="fault", cursor=cursor, reason="profile")
            row = dict(id=number(log["id"]), user=number(log["user_id"]), time=number(log["time"]))
            if rows and int(row["id"]) <= int(rows[-1]["id"]):
                raise ValueError("ordem inválida")
            rows.append(row)
        if cursor != "0" and (not rows or rows[0]["id"] != cursor):
            return self.send(kind="fault", cursor=cursor, reason="missing_anchor")
        result = self.send(kind="page", cursor=cursor, rows=rows)
        if result["cursor"] != (rows[-1]["id"] if rows else cursor):
            raise ValueError("confirmação inválida")
        return len(rows) == LIMIT


if __name__ == "__main__":
    gateway = Gateway(os.environ)
    retry = 5
    while True:
        try:
            more = gateway.cycle()
            retry = 5
            time.sleep(1.5 if more else 5)
        except Exception:
            print("Sincronização interrompida. Confira a conexão e os alertas no RH.", flush=True)
            time.sleep(retry)
            retry = min(retry * 2, 300)
