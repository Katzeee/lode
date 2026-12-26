// Purpose: Generates shell completion scripts directly from the declarative CLI command specification.

import { LodeAppError } from "@lode/client";
import { CLI_COMMANDS } from "./spec.ts";

export function renderCompletion(shell: string): string {
  const topCommands = CLI_COMMANDS.map((cmd) => cmd.name);
  switch (shell) {
    case "bash":
      return [
        "_lode_completions() {",
        `  local commands="${topCommands.join(" ")}"`,
        "  if [[ ${COMP_CWORD} -eq 1 ]]; then",
        '    COMPREPLY=( $(compgen -W "${commands}" -- "${COMP_WORDS[1]}") )',
        "  fi",
        "}",
        "complete -F _lode_completions lode",
        "",
      ].join("\n");
    case "zsh":
      return [
        "#compdef lode",
        "_lode() {",
        `  local -a commands=(${topCommands.map((c) => `'${c}'`).join(" ")})`,
        "  _describe 'command' commands",
        "}",
        "compdef _lode lode",
        "",
      ].join("\n");
    case "fish":
      return `${topCommands.map((c) => `complete -c lode -n "__fish_use_subcommand" -a "${c}"`).join("\n")}\n`;
    case "powershell":
      return [
        "Register-ArgumentCompleter -Native -CommandName lode -ScriptBlock {",
        "  param($wordToComplete)",
        `  @(${topCommands.map((c) => `'${c}'`).join(", ")}) | Where-Object { $_ -like "$wordToComplete*" } |`,
        "    ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }",
        "}",
        "",
      ].join("\n");
    default:
      throw new LodeAppError("INVALID_INPUT", `Unsupported shell "${shell}". Expected bash, zsh, fish, or powershell.`);
  }
}
