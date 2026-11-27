#!/usr/bin/env python3
"""
Tests determinism and uniqueness of DecodeX CTF per-team parameters.
"""

import sys
import os
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from tools.gen_team_assets import derive_team_seed, generate_replay_csv, DEFAULT_SECRET

class TestDeterminism(unittest.TestCase):
    def test_same_team_same_output(self):
        """Same team name with same secret must produce identical seeds and parameters."""
        team = "CyberKnights"
        seed1 = derive_team_seed(team, DEFAULT_SECRET)
        seed2 = derive_team_seed(team, DEFAULT_SECRET)
        self.assertEqual(seed1["seed_hex"], seed2["seed_hex"])
        self.assertEqual(seed1["expected_clicks"], seed2["expected_clicks"])
        self.assertEqual(seed1["ghost_score"], seed2["ghost_score"])
        self.assertEqual(seed1["flag"], seed2["flag"])

        # Check replay.csv determinism
        csv1 = generate_replay_csv(seed1["seed_int"])
        csv2 = generate_replay_csv(seed2["seed_int"])
        self.assertEqual(csv1, csv2)

    def test_case_and_whitespace_insensitivity(self):
        """Team names differing only by case or whitespace must map to the same seed."""
        s1 = derive_team_seed("CyberKnights  ", DEFAULT_SECRET)
        s2 = derive_team_seed("  cyberknights", DEFAULT_SECRET)
        self.assertEqual(s1["seed_hex"], s2["seed_hex"])
        self.assertEqual(s1["flag"], s2["flag"])

    def test_different_teams_different_outputs(self):
        """Different teams must get different seeds and flags."""
        teams = ["TeamA", "TeamB", "CyberAlpha", "ShadowBit", "NullPointer"]
        seeds = set()
        flags = set()
        for t in teams:
            meta = derive_team_seed(t, DEFAULT_SECRET)
            seeds.add(meta["seed_hex"])
            flags.add(meta["flag"])
        self.assertEqual(len(seeds), len(teams), "All seeds must be unique")
        self.assertEqual(len(flags), len(teams), "All flags must be unique")

    def test_secret_changes_outputs(self):
        """Changing the SECRET changes the derived parameters."""
        s1 = derive_team_seed("TeamAlpha", "SECRET_KEY_ONE")
        s2 = derive_team_seed("TeamAlpha", "SECRET_KEY_TWO")
        self.assertNotEqual(s1["seed_hex"], s2["seed_hex"])
        self.assertNotEqual(s1["flag"], s2["flag"])

if __name__ == "__main__":
    unittest.main()
