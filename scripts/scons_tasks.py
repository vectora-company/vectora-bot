"""Comandos do SCons, compartilhados com os testes das tarefas."""

import os
from pathlib import Path
import shutil
import subprocess
import sys

HELP = """Vectora Bot — tarefas disponíveis

  scons                 exibe esta ajuda
  scons install         instala dependências com bun.lock
  scons build           compila o CLI TypeScript em dist/
  scons dev             inicia o painel local pelo código-fonte
  scons start           inicia o CLI compilado com Node
  scons lint            verifica a formatação e regras do projeto
  scons typecheck       verifica os tipos TypeScript
  scons test            executa os testes
  scons tests           alias de test
  scons check           executa lint, typecheck e testes
  scons package         gera o pacote independente em .vectora-build/
  scons update          atualiza dependências respeitando os ranges
  scons update --latest atualiza dependências inclusive versões principais
  scons ci              instala, compila e verifica
  scons clean           remove dist/ e .vectora-build/

Use --command=chat (ou serve, telegram, whatsapp, slack, discord, panel)
com dev/start para escolher o comando do Bot. A Engine é resolvida pelo
checkout irmão ../engine ou por VECTORA_ENGINE_PATH.
O padrão de dev é panel; o de start é serve (exige configuração GitHub).
"""

SCRIPTS = {
    "build": "build",
    "lint": "lint",
    "typecheck": "typecheck",
    "test": "test",
    "check": "check",
    "package": "bot:package",
}

TASKS = ("help", "install", "build", "dev", "start", "lint", "typecheck",
         "test", "tests", "check", "package", "update", "ci", "clean")

BOT_COMMANDS = frozenset(("serve", "chat", "telegram", "whatsapp", "slack",
                          "discord", "panel", "engine", "config-check", "identity"))


def commands_for(name, *, latest=False, bot_command=None):
    """Retorna comandos sem passar pelo shell."""
    if name == "tests":
        name = "test"
    if name in SCRIPTS:
        return [("bun", "run", SCRIPTS[name])]
    if name == "install":
        return [("bun", "install", "--frozen-lockfile", "--ignore-scripts")]
    if name == "update":
        return [("bun", "update", *(("--latest",) if latest else ()))]
    if name in ("dev", "start"):
        if bot_command is None:
            bot_command = "panel" if name == "dev" else "serve"
        if bot_command not in BOT_COMMANDS:
            raise ValueError(f"Comando do Bot desconhecido: {bot_command}")
        if name == "dev":
            return [("bun", "run", "i18n"), ("bun", "src/cli.ts", bot_command)]
        return [("node", "dist/cli.js", bot_command)]
    if name == "ci":
        return [*commands_for("install"), *commands_for("build"),
                *commands_for("check")]
    return []


def execute_task(name, root, *, latest=False, bot_command=None):
    if name == "help":
        print(HELP)
        return 0
    if name == "clean":
        for directory in ("dist", ".vectora-build"):
            path = Path(root) / directory
            if path.is_symlink():
                path.unlink()
            elif path.is_dir():
                shutil.rmtree(path)
        return 0
    try:
        commands = commands_for(name, latest=latest, bot_command=bot_command)
        for command in commands:
            executable = shutil.which(command[0])
            if not executable:
                print(f"Ferramenta ausente: {command[0]}. Instale-a e tente novamente.",
                      file=sys.stderr)
                return 1
            result = subprocess.run([executable, *command[1:]], cwd=root,
                                    env=os.environ.copy(), check=False)
            if result.returncode:
                return result.returncode if result.returncode > 0 else 1
        return 0
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
