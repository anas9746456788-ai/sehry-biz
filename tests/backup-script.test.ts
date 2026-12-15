import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const script = join(process.cwd(), "deploy", "windows-nightly-backup.ps1");

test("backup defaults to the Compose uploads mount and keeps an explicit local mode", () => {
  const source = readFileSync(script, "utf8");
  assert.match(source, /\[string\]\$DeploymentMode = "Docker"/);
  assert.match(source, /docker compose exec -T app tar -C \/app\/storage\/uploads -czf -/);
  assert.match(source, /tar -C storage\/uploads -czf/);
});

test("backup archive entry check detects empty and non-empty uploads", { skip: process.platform !== "win32" }, () => {
  const path = script.replaceAll("'", "''");
  const command = `$tokens=$null; $errors=$null; $ast=[System.Management.Automation.Language.Parser]::ParseFile('${path}',[ref]$tokens,[ref]$errors); ` +
    `if($errors.Count){throw $errors[0]}; ` +
    `$fn=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Test-UploadsArchiveHasFiles'},$true); ` +
    `if(!$fn){throw 'Missing archive check'}; Invoke-Expression $fn.Extent.Text; ` +
    `if((Test-UploadsArchiveHasFiles @('./','./empty/')) -or -not (Test-UploadsArchiveHasFiles @('./','./employees/','./employees/photo.webp'))){throw 'Invalid archive check'}`;
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { stdio: "pipe" });
});