// Purpose: Generates recursive multi-level shell completion scripts directly from the hierarchical CLI command tree.

import { LodeAppError } from "@lode/client";
import { CLI_COMMANDS, type CliCommandSpec } from "./spec.ts";

type SubcommandTableEntry = Readonly<{ path: readonly string[]; subs: readonly string[] }>;

function collectSubcommandEntries(
  commands: readonly CliCommandSpec[],
  prefix: readonly string[] = [],
): SubcommandTableEntry[] {
  const entries: SubcommandTableEntry[] = [];
  for (const cmd of commands) {
    if (cmd.subcommands !== undefined && cmd.subcommands.length > 0) {
      const path = [...prefix, cmd.name];
      entries.push({ path, subs: cmd.subcommands.map((sub) => sub.name) });
      entries.push(...collectSubcommandEntries(cmd.subcommands, path));
    }
  }
  return entries;
}

export function renderCompletion(shell: string): string {
  const topCommands = CLI_COMMANDS.map((cmd) => cmd.name);
  const allEntries = collectSubcommandEntries(CLI_COMMANDS);
  const level1 = allEntries.filter((e) => e.path.length === 1);
  const level2 = allEntries.filter((e) => e.path.length === 2);

  switch (shell) {
    case "bash": {
      const l1Cases = level1
        .map((e) => `      ${e.path[0]}) COMPREPLY=( $(compgen -W "${e.subs.join(" ")}" -- "\${COMP_WORDS[2]}") ) ;;`)
        .join("\n");
      const l2Cases = level2
        .map(
          (e) =>
            `      "${e.path.join(" ")}") COMPREPLY=( $(compgen -W "${e.subs.join(" ")}" -- "\${COMP_WORDS[3]}") ) ;;`,
        )
        .join("\n");
      return [
        "_lode_completions() {",
        `  local commands="${topCommands.join(" ")}"`,
        "  if [[ ${COMP_CWORD} -eq 1 ]]; then",
        '    COMPREPLY=( $(compgen -W "${commands}" -- "${COMP_WORDS[1]}") )',
        "  elif [[ ${COMP_CWORD} -eq 2 ]]; then",
        '    case "${COMP_WORDS[1]}" in',
        l1Cases,
        "    esac",
        "  elif [[ ${COMP_CWORD} -eq 3 ]]; then",
        '    case "${COMP_WORDS[1]} ${COMP_WORDS[2]}" in',
        l2Cases,
        "    esac",
        "  fi",
        "}",
        "complete -F _lode_completions lode",
        "",
      ].join("\n");
    }
    case "zsh": {
      const l1Cases = level1
        .map((e) => `      ${e.path[0]}) _values 'subcommand' ${e.subs.map((s) => `'${s}'`).join(" ")} ;;`)
        .join("\n");
      const l2Cases = level2
        .map((e) => `      "${e.path.join(" ")}") _values 'subcommand' ${e.subs.map((s) => `'${s}'`).join(" ")} ;;`)
        .join("\n");
      return [
        "#compdef lode",
        "_lode() {",
        `  local -a commands=(${topCommands.map((c) => `'${c}'`).join(" ")})`,
        "  if (( CURRENT == 2 )); then",
        "    _describe 'command' commands",
        "  elif (( CURRENT == 3 )); then",
        '    case "$words[2]" in',
        l1Cases,
        "    esac",
        "  elif (( CURRENT == 4 )); then",
        '    case "$words[2] $words[3]" in',
        l2Cases,
        "    esac",
        "  fi",
        "}",
        "compdef _lode lode",
        "",
      ].join("\n");
    }
    case "fish": {
      const lines = topCommands.map((c) => `complete -c lode -n "__fish_use_subcommand" -a "${c}"`);
      for (const entry of level1) {
        for (const sub of entry.subs) {
          lines.push(
            `complete -c lode -n "__fish_seen_subcommand_from ${entry.path[0]}; and not __fish_seen_subcommand_from ${entry.subs.join(" ")}" -a "${sub}"`,
          );
        }
      }
      for (const entry of level2) {
        for (const sub of entry.subs) {
          lines.push(
            `complete -c lode -n "__fish_seen_subcommand_from ${entry.path[0]}; and __fish_seen_subcommand_from ${entry.path[1]}" -a "${sub}"`,
          );
        }
      }
      return `${lines.join("\n")}\n`;
    }
    case "powershell": {
      const mapEntries = allEntries
        .map((e) => `    '${e.path.join(" ")}' = @(${e.subs.map((s) => `'${s}'`).join(", ")})`)
        .join("\n");
      return [
        "Register-ArgumentCompleter -Native -CommandName lode -ScriptBlock {",
        "  param($wordToComplete, $commandAst, $cursorPosition)",
        `  $top = @(${topCommands.map((c) => `'${c}'`).join(", ")})`,
        "  $subs = @{",
        mapEntries,
        "  }",
        "  $elements = @($commandAst.CommandElements | ForEach-Object { $_.Extent.Text })",
        "  $key2 = if ($elements.Count -ge 3) { \"$($elements[1]) $($elements[2])\" } else { '' }",
        "  $key1 = if ($elements.Count -ge 2) { $elements[1] } else { '' }",
        "  $candidates = if ($subs.ContainsKey($key2)) { $subs[$key2] } elseif ($subs.ContainsKey($key1)) { $subs[$key1] } else { $top }",
        '  $candidates | Where-Object { $_ -like "$wordToComplete*" } |',
        "    ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }",
        "}",
        "",
      ].join("\n");
    }
    default:
      throw new LodeAppError("INVALID_INPUT", `Unsupported shell "${shell}". Expected bash, zsh, fish, or powershell.`);
  }
}
