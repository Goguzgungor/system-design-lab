#!/usr/bin/env node
// Test double for a CLI that prints something other than JSON and exits 0 (without reading stdin).
process.stdout.write("Welcome to Claude Code!\nThis is not JSON.\n");
