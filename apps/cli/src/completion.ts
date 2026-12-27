// Purpose: Generates shell completion scripts with subcommand awareness directly from the hierarchical CLI command tree.

import { LodeAppError } from "@lode/client";
import { CLI_COMMANDS } from "./spec.ts";

export function renderCompletion(shell: string): string {
  const topCommands = CLI_COMMANDS.map((cmd) => cmd.name);
  const subcommandPairs = CLI_COMMANDS.filter((cmd) => cmd.subcommands !== undefined && cmd.subcommands.length > 0).map(
    (cmd) => ({ name: cmd.name, subs: cmd.subcommands!.map((sub) => sub.name) }),
  );

  switch (shell) {
    case "bash": {
      const cases = subcommandPairs
        .map(
          (pair) =>
            `      ${pair.name}) COMPREPLY=( $(compgen -W "${pair.subs.join(" ")}" -- "\${COMP_WORDS[2]}") ) ;;`,
        )
        .join("\n");
      return [
        "_lode_completions() {",
        `  local commands="${topCommands.join(" ")}"`,
        "  if [[ ${COMP_CWORD} -eq 1 ]]; then",
        '    COMPREPLY=( $(compgen -W "${commands}" -- "${COMP_WORDS[1]}") )',
        "  elif [[ ${COMP_CWORD} -eq 2 ]]; then",
        '    case "${COMP_WORDS[1]}" in',
        cases,
        "    esac",
        "  fi",
        "}",
        "complete -F _lode_completions lode",
        "",
      ].join("\n");
    }
    case "zsh": {
      const subCases = subcommandPairs
        .map((pair) => `      ${pair.name}) _values 'subcommand' ${pair.subs.map((s) => `'${s}'`).join(" ")} ;;`)
        .join("\n");
      return [
        "#compdef lode",
        "_lode() {",
        `  local -a commands=(${topCommands.map((c) => `'${c}'`).join(" ")})`,
        "  if (( CURRENT == 2 )); then",
        "    _describe 'command' commands",
        "  elif (( CURRENT == 3 )); then",
        '    case "$words[2]" in',
        subCases,
        "    esac",
        "  fi",
        "}",
        "compdef _lode lode",
        "",
      ].join("\n");
    }
    case "fish": {
      const lines = topCommands.map((c) => `complete -c lode -n "__fish_use_subcommand" -a "${c}"`);
      for (const pair of subcommandPairs) {
        for (const sub of pair.subs) {
          lines.push(`complete -c lode -n "__fish_seen_subcommand_from ${pair.name}" -a "${sub}"`);
        }
      }
      return `${lines.join("\n")}\n`;
    }
    case "powershell": {
      const mapEntries = subcommandPairs
        .map((pair) => `    '${pair.name}' = @(${pair.subs.map((s) => `'${s}'`).join(", ")})`)
        .join("\n");
      return [
        "Register-ArgumentCompleter -Native -CommandName lode -ScriptBlock {",
        "  param($wordToComplete, $commandAst, $cursorPosition)",
        `  $top = @(${topCommands.map((c) => `'${c}'`).join(", ")})`,
        "  $subs = @{",
        mapEntries,
        "  }",
        "  $elements = $commandAst.CommandElements | ForEach-Object { $_.Extent.Text }",
        "  $candidates = if ($elements.Count -ge 2 -and $subs.ContainsKey($elements[1])) { $subs[$elements[1]] } else { $top }",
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
