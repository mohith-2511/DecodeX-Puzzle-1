#!/usr/bin/env python3
"""
DecodeX CTF - Automated Test Suite
Verifies:
1. Determinism and layout uniqueness per team.
2. W in [5, 10], G in [15, 20], G > W constraints.
3. Password rejection with identical generic errors.
4. Flap counting matches a scripted client's count for a full run.
5. Telemetry solver recovers "it was always in the flap".
6. Gated downloads and flap.wav are never served before their required stages.
"""

import sys
import os
import unittest
import urllib.request
import urllib.parse
import json
import time
import hashlib
import hmac

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from tools.solve_example import solve_telemetry

BASE_URL = os.environ.get("TEST_BASE_URL", "http://127.0.0.1:8080")
SECRET = os.environ.get("SECRET", "DECODEX_MASTER_SECRET_2026")

def derive_test_params(team_name: str, secret: str = SECRET):
    norm = team_name.strip().replace("  ", " ").lower()
    h = hmac.new(secret.encode("utf-8"), norm.encode("utf-8"), hashlib.sha256).hexdigest()
    w = (int(h[6:10], 16) % 6) + 5
    g = (int(h[10:14], 16) % 6) + 15
    team_tag = h[:6]
    return {"seed": h, "w": w, "g": g, "tag": team_tag}

class TestDecodeXChallenge(unittest.TestCase):

    def test_1_determinism_and_uniqueness(self):
        """Same team gives identical W/G/tag; different teams differ."""
        team_a = "CyberKnights"
        res_a1 = derive_test_params(team_a)
        res_a2 = derive_test_params(team_a)
        self.assertEqual(res_a1, res_a2, "Determinism failed for same team")

        team_b = "ShadowCrew"
        res_b = derive_test_params(team_b)
        self.assertNotEqual(res_a1["seed"], res_b["seed"], "Seeds should differ for different teams")
        self.assertNotEqual(res_a1["tag"], res_b["tag"], "Team tags should differ")

    def test_2_w_g_constraints(self):
        """W in 5-10, G in 15-20, and G > W strictly across 100 test teams."""
        for i in range(100):
            team = f"team_variant_{i}"
            params = derive_test_params(team)
            w = params["w"]
            g = params["g"]
            self.assertTrue(5 <= w <= 10, f"W={w} out of range [5, 10] for {team}")
            self.assertTrue(15 <= g <= 20, f"G={g} out of range [15, 20] for {team}")
            self.assertGreater(g, w, f"G={g} is not greater than W={w} for {team}")

    def test_3_password_rejection_uniform_generic_error(self):
        """Wrong passwords are rejected with the same generic error for every failure type."""
        endpoint = f"{BASE_URL}/api/login"

        test_payloads = [
            {"team": "testteam", "password": "wrong_password"},
            {"team": "testteam", "password": "testteam"},
            {"team": "testteam", "password": "123"},
            {"team": "testteam", "password": "TESTTEAM1234"},
            {"team": "nonexistent_squad", "password": "invalid_pass"}
        ]

        expected_error = "Invalid credentials."

        for i, payload in enumerate(test_payloads):
            req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "X-Forwarded-For": f"10.99.1.{i+1}"
                }
            )
            try:
                urllib.request.urlopen(req)
                self.fail(f"Login should have failed for: {payload}")
            except urllib.error.HTTPError as e:
                self.assertEqual(e.code, 401)
                body = json.loads(e.read().decode("utf-8"))
                self.assertEqual(body.get("error"), expected_error, f"Error message mismatch for: {payload}")

    def test_4_scripted_client_flap_count(self):
        """The server flap count equals a scripted client's count for a full run."""
        team = f"scripted_{int(time.time()*1000)}"
        password = team + "123"

        # 1. Login
        login_req = urllib.request.Request(
            f"{BASE_URL}/api/login",
            data=json.dumps({"team": team, "password": password}).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Forwarded-For": f"10.99.2.{int(time.time())%250}"}
        )
        login_res = urllib.request.urlopen(login_req)
        cookie = login_res.headers.get("Set-Cookie").split(";")[0]

        # 2. Clear Wall & Start Run
        headers = {"Content-Type": "application/json", "Cookie": cookie}
        wall_req = urllib.request.Request(f"{BASE_URL}/api/wall-cleared", data=b"{}", headers=headers)
        urllib.request.urlopen(wall_req)

        start_req = urllib.request.Request(f"{BASE_URL}/api/start-run", data=b"{}", headers=headers)
        urllib.request.urlopen(start_req)

        # 3. Flap exactly 17 times
        expected_flaps = 17
        for _ in range(expected_flaps):
            flap_req = urllib.request.Request(f"{BASE_URL}/api/flap", data=b"{}", headers=headers)
            urllib.request.urlopen(flap_req)

        # 4. Clear Goal
        goal_req = urllib.request.Request(f"{BASE_URL}/api/goal-cleared", data=b"{}", headers=headers)
        urllib.request.urlopen(goal_req)

        # 5. Verify incorrect count fails
        wrong_req = urllib.request.Request(
            f"{BASE_URL}/api/verify-flaps",
            data=json.dumps({"count": expected_flaps + 2}).encode("utf-8"),
            headers=headers
        )
        try:
            urllib.request.urlopen(wrong_req)
            self.fail("Incorrect count should have been rejected")
        except urllib.error.HTTPError as e:
            self.assertEqual(e.code, 400)

        # 6. Verify exact count succeeds
        correct_req = urllib.request.Request(
            f"{BASE_URL}/api/verify-flaps",
            data=json.dumps({"count": expected_flaps}).encode("utf-8"),
            headers=headers
        )
        correct_res = urllib.request.urlopen(correct_req)
        body = json.loads(correct_res.read().decode("utf-8"))
        self.assertTrue(body.get("success"), "Exact count verification should succeed")

    def test_5_telemetry_solver(self):
        """Telemetry solver recovers the exact phrase 'it was always in the flap'."""
        telemetry_file = os.path.join(os.path.dirname(__file__), "..", "assets_private", "telemetry.csv")
        self.assertTrue(os.path.exists(telemetry_file), "assets_private/telemetry.csv must exist")

        recovered = solve_telemetry(telemetry_file)
        self.assertEqual(recovered, "it was always in the flap")

    def test_6_stage_gating_route_protection(self):
        """flap.wav and downloads are never served before their required stages."""
        unauthed_replay = f"{BASE_URL}/downloads/replay.csv"
        unauthed_telemetry = f"{BASE_URL}/downloads/telemetry.csv"
        unauthed_flap = f"{BASE_URL}/media/flap.wav"

        # 1. Unauthenticated requests return 401
        for url in [unauthed_replay, unauthed_telemetry, unauthed_flap]:
            try:
                urllib.request.urlopen(url)
                self.fail(f"Unauthenticated request to {url} should have returned 401")
            except urllib.error.HTTPError as e:
                self.assertEqual(e.code, 401)

        # 2. Authenticated in 'play' stage returns 403
        team = f"stage_{int(time.time()*1000)}"
        login_req = urllib.request.Request(
            f"{BASE_URL}/api/login",
            data=json.dumps({"team": team, "password": team + "123"}).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Forwarded-For": f"10.99.3.{int(time.time())%250}"}
        )
        login_res = urllib.request.urlopen(login_req)
        cookie = login_res.headers.get("Set-Cookie").split(";")[0]
        headers = {"Cookie": cookie}

        for url in [unauthed_replay, unauthed_telemetry, unauthed_flap]:
            try:
                urllib.request.urlopen(urllib.request.Request(url, headers=headers))
                self.fail(f"Request to {url} during 'play' stage should have returned 403")
            except urllib.error.HTTPError as e:
                self.assertEqual(e.code, 403)

if __name__ == "__main__":
    unittest.main()
