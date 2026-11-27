#!/usr/bin/env python3
"""
Tests the reference solver against multiple teams.
Verifies that replay.csv always recovers the exact message across varying seeds.
"""

import sys
import os
import unittest
import tempfile
import shutil

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from tools.gen_team_assets import generate_assets_for_team, MESSAGE
from tools.solve_example import solve_stage2_timing, solve_stage3_spectrogram

class TestSolver(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.temp_dir)

    def test_solve_multiple_teams(self):
        """Verify that every team's replay.csv decodes cleanly to MESSAGE."""
        test_teams = ["Alpha", "Beta", "Gamma", "Delta_9", "CyberSquad"]
        for team in test_teams:
            out_dir = os.path.join(self.temp_dir, team)
            meta = generate_assets_for_team(team, out_dir=out_dir)
            
            # Solve Stage 2
            recovered_msg = solve_stage2_timing(meta["csv_path"])
            self.assertEqual(recovered_msg, MESSAGE, f"Failed to recover timing message for {team}")

            # Solve Stage 3
            out_img = os.path.join(out_dir, "spec.png")
            spec_info = solve_stage3_spectrogram(meta["wav_path"], out_img)
            self.assertTrue(os.path.exists(out_img), "Spectrogram image was not created")
            self.assertGreater(os.path.getsize(out_img), 1000, "Spectrogram image is too small")

if __name__ == "__main__":
    unittest.main()
