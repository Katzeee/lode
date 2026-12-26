// Purpose: Generates shell completion scripts for the lode CLI across bash, zsh, fish, and PowerShell.

import { LodeAppError } from "@lode/client";

const TOP_COMMANDS = [
  "workspace",
  "daemon",
  "show",
  "search",
  "query",
  "tag",
  "field",
  "add",
  "journal",
  "edit",
  "done",
  "mv",
  "rm",
  "export",
  "import",
  "completion",
  "mcp",
];

export function renderCompletion(shell: string): string {
  switch (shell) {
    case "bash":
      return [
        "_lode_completions() {",
        `  local commands="${TOP_COMMANDS.join(" ")}"`,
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
        `  local -a commands=(${TOP_COMMANDS.map((c) => `'${c}'`).join(" ")})`,
        "  _describe 'command' commands",
        "}",
        "compdef _lode lode",
        "",
      ].join("\n");
    case "fish":
      return `${TOP_COMMANDS.map((c) => `complete -c lode -n "__fish_use_subcommand" -a "${c}"`).join("\n")}\n`;
    case "powershell":
      return [
        "Register-ArgumentCompleter -Native -CommandName lode -ScriptBlock {",
        "  param($wordToComplete)",
        `  @(${TOP_COMMANDS.map((c) => `'${c}'`).join(", ")}) | Where-Object { $_ -like "$wordToComplete*" } |`,
        "    ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }",
        "}",
        "",
      ].join("\n");
    default:
      throw new LodeAppError("INVALID_INPUT", `Unsupported shell "${shell}". Expected bash, zsh, fish, or powershell.`);
  }
}
