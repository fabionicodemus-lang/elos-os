"""Bancada local. A assinatura e a paginação são as do conector de operação."""
import http.client
import json
import os
import sys
import time
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "idface"))
import gateway

epoch = int(os.environ["EPOCH"])
records = []
online = True


def add(seq, user=42):
    records.append(dict(id=seq, time=epoch, user_id=user, event=7,
                        device_id=9007199254740993, log_type_id=-1, photo="descartar"))


def simulation(origin, path, body, headers, context):
    if origin == "reader":
        cmd = path.split("?")[0]
        if cmd == "/login.fcgi":
            return {"session": "demo"}
        assert path.endswith("?session=demo")
        if cmd == "/system_information.fcgi":
            return dict(serial="DEMO", version="v1", device_id=9007199254740993, time=int(time.time()))
        if cmd == "/get_configuration.fcgi":
            return dict(general=dict(attendance_mode="1"), identifier=dict(log_type="0"))
        assert cmd == "/load_objects.fcgi"
        args = json.loads(body)
        assert args["object"] == "access_logs" and args["order"] == ["ascending", "id"]
        filters = args["where"]["access_logs"]
        assert filters["event"] == 7 and "photo" not in args["fields"]
        return {"access_logs": [r for r in records if r["id"] >= filters["id"][">="]][:args["limit"]]}
    if not online:
        raise ConnectionError("queda simulada")
    assert b"photo" not in body
    conn = http.client.HTTPConnection("127.0.0.1", int(os.environ["PORT"]), timeout=10)
    conn.request("POST", path, body, {"Content-Type": "application/json", **headers})
    answer = conn.getresponse()
    data = json.loads(answer.read())
    conn.close()
    assert answer.status == 200, answer.status
    return data


with patch.object(gateway, "post", simulation):
    env = dict(ATTENDANCE_DEVICE=os.environ["DEVICE"], ATTENDANCE_HMAC_HEX=os.environ["KEY"],
               IDFACE_ORIGIN="reader", IDFACE_LOGIN="demo", IDFACE_PASSWORD="demo", ELOS_ORIGIN="elos",
               IDFACE_ID="9007199254740993", IDFACE_SERIAL="DEMO", IDFACE_FIRMWARE="v1")
    reader = gateway.Gateway(env)
    add(1)
    assert not reader.cycle()
    online = False
    for i in range(2, 112):
        add(i * 2)
    add(9007199254740995, 88)
    try:
        reader.cycle()
        raise AssertionError("a queda deve impedir avanço")
    except ConnectionError:
        pass
    online = True
    reader = gateway.Gateway(env)
    assert reader.cycle()
    assert not reader.cycle()
    assert not reader.cycle()
