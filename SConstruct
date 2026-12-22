"""Tarefas de desenvolvimento do Vectora Bot."""

import os
import sys

ROOT = Dir(".").abspath
sys.path.insert(0, ROOT)

from scripts.scons_tasks import HELP, TASKS, execute_task

AddOption("--latest", dest="latest", action="store_true", default=False,
          help="Atualiza dependências inclusive versões principais")
AddOption("--command", dest="bot_command", default="serve",
          help="Comando do Bot para dev/start, por exemplo --command=chat")


def task_action(name):
    def action(target, source, env):
        return execute_task(name, ROOT, latest=GetOption("latest"),
                            bot_command=GetOption("bot_command"))
    return Action(action, "Executando " + name)


env = Environment(tools=[], ENV=dict(os.environ))
for name in TASKS:
    node = env.Alias(name, [], task_action(name))
    AlwaysBuild(node)

Default("help")
Help(HELP)
