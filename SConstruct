"""Tarefas locais do Vectora Bot."""
import subprocess

def run_command(command):
    def action(target, source, env):
        return subprocess.call(command, shell=True)
    return action

env = Environment(tools=[])
for name, command in {
    "check": "bun run check",
    "lint": "bun run lint",
    "build": "bun run build",
    "test": "bun run test",
    "package": "bun run bot:package",
}.items():
    env.Alias(name, [], Action(run_command(command), command))
    AlwaysBuild(name)
Default("check")
