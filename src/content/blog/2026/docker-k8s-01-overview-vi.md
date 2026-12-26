---
title: 'Container đầu tiên: cùng một app, chạy trên laptop và trong Docker'
description: 'Chạy một file Python nhỏ trên laptop rồi chạy lại trong container, xem chính xác cái gì thay đổi: bản Python, OS, PID 1, user và filesystem. Có output thật ở từng bước, kèm bản đồ 12 bài của series.'
date: 2026-08-05
category: DevOps
tags: [docker-k8s, docker, devops]
lang: vi
translationKey: docker-k8s-01
series: docker-k8s
part: 1
cover: images/s11-p01-hero.png
---

Bài mở đầu này cho bạn chạy một file Python nhỏ hai lần: một lần trên laptop, một lần trong container. Sau đó so hai output với nhau từng dòng để thấy container thay đổi những gì. Bạn chỉ cần cài Docker và mở terminal.

## Bạn sẽ dựng được gì

Cùng một file `app.py`, chạy theo hai cách. Code giữ nguyên, còn các dòng in ra thì khác nhau:

| `app.py` in ra | Trên laptop | Trong container |
|---|---|---|
| python | 3.13.12 | 3.13.18 |
| os | OS của laptop bạn | Debian GNU/Linux 13 (trixie) |
| hostname | tên laptop của bạn | 7717e07b1a7a |
| pid | 2268293 | **1** |
| user id | 1000 | **0** (root) |

Các giá trị gắn với máy của mình (tên OS, hostname, thư mục gốc) đã được thay bằng placeholder. Máy bạn chạy ra cũng sẽ khác.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Image** | Gói đóng băng, chỉ đọc: phần userland của OS, runtime, thư viện. `python:3.13-slim` là một image. |
| **Container** | Một process đang chạy, sinh ra từ image, có góc nhìn hệ thống riêng và bị cách ly. |
| **`docker run`** | Tạo container từ image và chạy một lệnh bên trong. |
| **PID 1** | Process đầu tiên trong danh sách process. Trong container, đó chính là lệnh của bạn. |
| **Bind mount** (`-v`) | Cho container thấy một thư mục trên laptop, gắn vào đường dẫn bạn chọn. |

## 1. Chạy app trên laptop

**Input.** Lưu file dưới đây thành `app.py` trong một thư mục trống. Nó in ra sáu thông tin về nơi nó đang chạy.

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

**Output** (đã thay các giá trị riêng của máy):

```text
python  : 3.13.12
os      : <your laptop's OS>
hostname: <your-laptop>
pid     : 2268293
user id : 1000
in /    : <your laptop's top-level folders> ...
```

**Để ý:** PID lên tới hơn hai triệu. Trên máy đang có hàng nghìn process, app của bạn chỉ là một trong số đó.

## 2. Chạy chính file đó trong container

**Code.** Vẫn đứng trong thư mục cũ:

```bash
docker run --rm -v "$PWD":/app -w /app python:3.13-slim python app.py
```

`-v "$PWD":/app` gắn thư mục hiện tại vào `/app` trong container. `-w /app` đặt thư mục làm việc là `/app`. `--rm` xoá container khi lệnh kết thúc.

**Output:**

```text
python  : 3.13.18
os      : Debian GNU/Linux 13 (trixie)
hostname: 7717e07b1a7a
pid     : 1
user id : 0
in /    : ['.dockerenv', 'app', 'bin', 'boot', 'dev'] ...
```

**Để ý:** bản Python và OS đến từ image, không phải từ laptop. Bạn chưa hề cài Python 3.13.18. Hostname chính là container ID.

```mermaid
flowchart LR
  F["app.py<br/>(một file, không sửa)"]
  F -- "python3 app.py" --> L["Laptop<br/>python 3.13.12<br/>pid 2268293, user id 1000"]
  F -- "docker run -v .:/app<br/>python:3.13-slim" --> C["Container<br/>python 3.13.18, Debian 13<br/>pid 1, user id 0"]
```

## 3. Giữ container chạy và nhìn vào bên trong

Container sống chừng nào process chính còn sống. Ta chạy một container ở chế độ nền, cho app đứng chờ:

**Code.**

```bash
docker run -d --name hello-app -v "$PWD":/app -w /app python:3.13-slim python app.py --wait
docker ps --filter name=hello-app
docker exec hello-app ls /proc | grep -E '^[0-9]+$'
docker exec hello-app cat /proc/1/cmdline | tr '\0' ' '
```

`docker exec` chạy thêm một lệnh bên trong container đang chạy. Image slim không có `ps`, nên ta đọc thẳng `/proc`.

**Output:**

```text
97d59f2509fcf65e6e3cf334669d3cc3efcfc818b3a2541f05b103eee1142cd2
CONTAINER ID   IMAGE              COMMAND                  CREATED         STATUS         PORTS     NAMES
97d59f2509fc   python:3.13-slim   "python app.py --wait"   3 seconds ago   Up 2 seconds             hello-app
1
8
python app.py --wait
```

**Để ý:** container chỉ thấy hai process. PID 1 là app của bạn. PID 8 là lệnh `ls` vừa chạy qua `docker exec`.

## 4. Một process, hai PID, hai filesystem

Giờ nhìn từ phía laptop, rồi thử tạo một file bên trong container.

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

**Để ý:** laptop thấy cùng app đó với PID 2268804. Nó là process bình thường, chỉ bị lọc góc nhìn. File mới chỉ nằm trong `/tmp` của container, còn `/tmp` của laptop không có.

```mermaid
flowchart TB
  subgraph H["Kernel của laptop: một danh sách process thật"]
    P["PID 2268804<br/>python app.py --wait"]
    HT["/tmp trên laptop<br/>không có made-inside.txt"]
    subgraph C["Container hello-app: góc nhìn riêng"]
      P1["PID 1<br/>python app.py --wait"]
      CT["/tmp trong container<br/>có made-inside.txt"]
    end
  end
  P -. "cùng một process" .- P1
```

**Dọn dẹp** những gì bài này đã tạo:

```bash
docker rm -f hello-app
docker rmi python:3.13-slim
```

## Lỗi hay gặp: quên bind mount

Image không chứa code của bạn. Thiếu `-v` thì trong container không có `app.py`:

```bash
docker run --rm python:3.13-slim python app.py
```

```text
python: can't open file '//app.py': [Errno 2] No such file or directory
```

**Cách sửa:** gắn thư mục vào bằng `-v "$PWD":/app -w /app`. Tới Phần 3, bạn sẽ copy code vào image của riêng mình.

## Tóm tắt

- Code không đổi. Image quyết định bản Python, file của OS và user mặc định.
- Trong container, lệnh của bạn là PID 1 và gần như không thấy process nào khác.
- Nhìn từ laptop, nó vẫn là một process bình thường. File nó tạo nằm trong filesystem riêng.

**Thử ngay:** thêm `--user 1000` ngay sau `docker run --rm` ở bước 2. Đoán dòng `user id` trước rồi mới chạy.

## Bản đồ series

| Phần | Tên bài | Học xong bạn làm được |
|---|---|---|
| 1 | Container đầu tiên: cùng một app, chạy trên laptop và trong Docker | thấy container thay đổi gì qua output thật |
| 2 | Container chỉ là một process | giải thích namespace và cgroup đứng sau bước 4 |
| 3 | Build image không xấu hổ | viết Dockerfile gọn, tận dụng được cache |
| 4 | Docker Compose: môi trường local thành code | bật app cùng database bằng một lệnh |
| 5 | Registry, tag & best practices | push, gắn tag và ghim phiên bản image an toàn |
| 6 | Vì sao cần một orchestrator | nhận ra lúc một máy không còn đủ |
| 7 | Kubernetes core: Pod, Deployment, Service | chạy app trên Kubernetes và mở cho bên ngoài gọi |
| 8 | Config, Secrets & traffic tìm Pod thế nào | nạp config và đưa traffic tới đúng Pod |
| 9 | State, storage & batch job trên K8s | giữ dữ liệu và chạy job một lần |
| 10 | Pattern deploy: rolling, blue-green, canary | lên bản mới mà không downtime |
| 11 | Managed Kubernetes & câu hỏi ECS | chọn giữa managed Kubernetes và ECS |
| 12 | CI/CD, security & tư duy container | build, scan và deploy từ pipeline |

## Tự kiểm tra

1. Bước 3 chỉ in ra PID 1 và 8. Các process khác trên laptop đi đâu?
2. Bạn xoá `hello-app` rồi chạy lại một container y như cũ. Còn `/tmp/made-inside.txt` không? Còn `/app/app.py` không?

<details><summary>Xem đáp án</summary>

1. Không đi đâu cả, chúng vẫn chạy. Container có PID namespace riêng, nên danh sách process của nó bắt đầu từ 1 và chỉ gồm process của chính nó.
2. `/tmp/made-inside.txt` mất, vì nó nằm trong writable layer của container cũ. `/app/app.py` vẫn còn, vì đó là thư mục trên laptop được gắn lại.

</details>

**Đọc thêm:** so sánh container với máy ảo, và cách namespace, cgroup tạo ra sự cách ly này, nằm ở Phần 2.

*Bài tiếp theo — Phần 2: Container chỉ là một process.*
