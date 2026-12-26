---
title: 'Your First Container: Same App, Laptop vs Docker'
description: 'Run one tiny Python file on your laptop and then in a container, and see exactly what changes: Python version, OS, PID 1, user and filesystem. Real output at every step, plus a map of the 12-part series.'
date: 2026-08-05
category: DevOps
tags: [docker-k8s, docker, devops]
lang: en
translationKey: docker-k8s-01
series: docker-k8s
part: 1
cover: images/s11-p01-hero.png
---

In this first lesson you run one tiny Python file twice: on your laptop, then inside a container. Then you compare the two outputs line by line. You will see exactly what a container changes. You need Docker and a terminal.

## What you will build

The same `app.py`, run two ways. Every line differs except the code itself:

| Printed by `app.py` | On the laptop | In the container |
|---|---|---|
| python | 3.13.12 | 3.13.18 |
| os | your laptop's OS | Debian GNU/Linux 13 (trixie) |
| hostname | your laptop's name | 7717e07b1a7a |
| pid | 2268293 | **1** |
| user id | 1000 | **0** (root) |

I replaced values specific to my machine (OS, hostname, folders) with placeholders. Yours will differ anyway.

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Image** | A frozen, read-only package: an OS userland, a runtime, libraries. `python:3.13-slim` is one. |
| **Container** | One running process started from an image, with its own isolated view of the system. |
| **`docker run`** | Create a container from an image and start one command inside it. |
| **PID 1** | The first process in a process list. Inside a container, it is your command. |
| **Bind mount** (`-v`) | Make a laptop folder visible inside the container at a chosen path. |

## 1. Run the app on your laptop

**Input.** Save this file as `app.py` in an empty folder. It prints six facts about wherever it runs.

```python
import os, platform, socket, sys, time

print("python  :", platform.python_version())
print("os      :", platform.freedesktop_os_release()["PRETTY_NAME"])
print("hostname:", socket.gethostname())
print("pid     :", os.getpid())
print("user id :", os.getuid())
print("in /    :", sorted(os.listdir("/"))[:5], "...")

if "--wait" in sys.argv:          # keep running so we can look inside
    print("waiting...", flush=True)
    time.sleep(3600)
```

**Code.**

```bash
python3 app.py
```

**Output** (host-specific values replaced):

```text
python  : 3.13.12
os      : <your laptop's OS>
hostname: <your-laptop>
pid     : 2268293
user id : 1000
in /    : <your laptop's top-level folders> ...
```

**Notice:** the large PID. Your app is one of thousands of processes on the machine.

## 2. Run the same file in a container

**Code.** From the same folder:

```bash
docker run --rm -v "$PWD":/app -w /app python:3.13-slim python app.py
```

`-v "$PWD":/app` shows your folder at `/app` inside. `-w /app` starts there. `--rm` deletes the container when the command ends.

**Output:**

```text
python  : 3.13.18
os      : Debian GNU/Linux 13 (trixie)
hostname: 7717e07b1a7a
pid     : 1
user id : 0
in /    : ['.dockerenv', 'app', 'bin', 'boot', 'dev'] ...
```

**Notice:** the Python version and the OS came from the image, not from your laptop. You never installed Python 3.13.18. The hostname is the container ID.

```mermaid
flowchart LR
  F["app.py<br/>(one file, unchanged)"]
  F -- "python3 app.py" --> L["Laptop<br/>python 3.13.12<br/>pid 2268293, user id 1000"]
  F -- "docker run -v .:/app<br/>python:3.13-slim" --> C["Container<br/>python 3.13.18, Debian 13<br/>pid 1, user id 0"]
```

## 3. Keep it running and look inside

A container lives as long as its main process. Start one that waits, in the background:

**Code.**

```bash
docker run -d --name hello-app -v "$PWD":/app -w /app python:3.13-slim python app.py --wait
docker ps --filter name=hello-app
docker exec hello-app ls /proc | grep -E '^[0-9]+$'
docker exec hello-app cat /proc/1/cmdline | tr '\0' ' '
```

`docker exec` runs an extra command inside a running container. The slim image has no `ps`, so we read `/proc` directly.

**Output:**

```text
97d59f2509fcf65e6e3cf334669d3cc3efcfc818b3a2541f05b103eee1142cd2
CONTAINER ID   IMAGE              COMMAND                  CREATED         STATUS         PORTS     NAMES
97d59f2509fc   python:3.13-slim   "python app.py --wait"   3 seconds ago   Up 2 seconds             hello-app
1
8
python app.py --wait
```

**Notice:** the container sees only two processes. PID 1 is your app. PID 8 is the `ls` you just ran through `docker exec`.

## 4. Same process, two PIDs, separate files

Look from the laptop's side, then write a file inside.

**Code.**

```bash
docker top hello-app -o pid,user,cmd
docker exec hello-app touch /tmp/made-inside.txt
docker exec hello-app ls /tmp
ls /tmp/made-inside.txt
```

**Output:**

```text
PID                 USER                CMD
2268804             root                python app.py --wait
made-inside.txt
ls: cannot access '/tmp/made-inside.txt': No such file or directory
```

**Notice:** the laptop sees the same app as PID 2268804. It is a normal process with a filtered view. The file exists inside the container's `/tmp` only. The laptop's `/tmp` never saw it.

```mermaid
flowchart TB
  subgraph H["Laptop kernel: one real process list"]
    P["PID 2268804<br/>python app.py --wait"]
    HT["/tmp on laptop<br/>no made-inside.txt"]
    subgraph C["Container hello-app: its own view"]
      P1["PID 1<br/>python app.py --wait"]
      CT["/tmp in container<br/>made-inside.txt"]
    end
  end
  P -. "same process" .- P1
```

**Clean up** everything this lesson created:

```bash
docker rm -f hello-app
docker rmi python:3.13-slim
```

## Common mistake: forgetting the bind mount

The image does not contain your code. Without `-v`, the container has no `app.py`:

```bash
docker run --rm python:3.13-slim python app.py
```

```text
python: can't open file '//app.py': [Errno 2] No such file or directory
```

**Fix:** mount the folder with `-v "$PWD":/app -w /app`. In Part 3 you copy the code into your own image instead.

## Recap

- The code stays the same. The image supplies the Python version, the OS files and the default user.
- Inside a container, your command is PID 1 and sees almost no other processes.
- From the laptop it is still an ordinary process. Its files stay in its own filesystem.

**Try it:** add `--user 1000` after `docker run --rm` in step 2. Predict the `user id` line before you run it.

## The series map

| Part | Title | You will be able to… |
|---|---|---|
| 1 | Your First Container: Same App, Laptop vs Docker | see what a container changes, from real output |
| 2 | A Container Is Just a Process | explain the namespaces and cgroups behind step 4 |
| 3 | Building Images That Don't Embarrass You | write a small, cache-friendly Dockerfile |
| 4 | Docker Compose: Your Local Environment as Code | start an app and its database with one command |
| 5 | Registries, Tags & Container Best Practices | push, tag and pin images safely |
| 6 | Why You Need an Orchestrator | tell when one host stops being enough |
| 7 | Kubernetes Core: Pod, Deployment, Service | run and expose an app on Kubernetes |
| 8 | Config, Secrets & How Traffic Finds Your Pod | inject config and route traffic to Pods |
| 9 | State, Storage & Batch Jobs on K8s | keep data and run one-off jobs |
| 10 | Deploy Patterns: Rolling, Blue-Green, Canary | ship a new version without downtime |
| 11 | Managed Kubernetes & the ECS Question | choose between managed Kubernetes and ECS |
| 12 | CI/CD, Security & Thinking in Containers | build, scan and deploy from a pipeline |

## Check yourself

1. Step 3 printed only PIDs 1 and 8. Where did all the other processes on the laptop go?
2. You remove `hello-app` and start a new container the same way. Is `/tmp/made-inside.txt` there? Is `/app/app.py`?

<details><summary>See answers</summary>

1. Nowhere. They still run. The container gets its own PID namespace, so its process list starts at 1 and shows only its own processes.
2. `/tmp/made-inside.txt` is gone: it lived in the old container's writable layer. `/app/app.py` is there, because it is your laptop folder, mounted again.

</details>

**Read more:** container versus virtual machine, and how namespaces and cgroups build this isolation, are covered in Part 2.

*Next — Part 2: A Container Is Just a Process.*
