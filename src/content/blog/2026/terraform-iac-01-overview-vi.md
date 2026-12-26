---
title: 'IaC & Terraform: tạo, sửa và xoá resource đầu tiên'
description: 'Bài học đầu tiên trong 15 phút, không cần tài khoản cloud: viết một file Terraform, xem trước mọi thay đổi bằng plan, đổi một giá trị, đọc diff rồi xoá sạch. Có output thật ở từng bước, kèm bản đồ 12 bài của series.'
date: 2026-08-05
category: DevOps
tags: [terraform-iac, terraform, devops]
lang: vi
translationKey: terraform-iac-01
series: terraform-iac
part: 1
cover: images/s12-p01-hero.png
---

Bài đầu tiên chạy trọn vòng Terraform ngay trên máy bạn: viết, init, plan, apply, sửa, destroy. Không đụng tới tài khoản cloud nào, nên không tốn tiền và không sợ hỏng gì. Yêu cầu: đã cài Terraform (bài dùng bản 1.14) và biết mở terminal.

## Bạn sẽ dựng được gì

Một thư mục nhỏ do Terraform quản lý. Terraform tạo một file config, viết lại file khi đổi một giá trị, và xoá file khi được yêu cầu. Đây là plan sẽ gặp ở bước 3 (đã cắt bớt):

```text
  # local_file.config must be replaced
-/+ resource "local_file" "config" {
      ~ content              = <<-EOT # forces replacement
            shop=funky-guinea
          - env=dev
          + env=staging
        EOT
…
Plan: 1 to add, 0 to change, 1 to destroy.
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Infrastructure as Code (IaC)** | Server, bucket, file được mô tả bằng file text và lưu trong git. |
| **Provider** | Plugin biết cách tạo một loại tài nguyên. Bài này dùng `local` (file) và `random` (tên ngẫu nhiên). |
| **Resource** | Một thứ do Terraform quản lý, ví dụ `local_file.config`. |
| **Plan** | Bản xem trước: Terraform sẽ tạo, sửa hay xoá gì. Lúc này chưa có gì xảy ra. |
| **State** | File `terraform.tfstate`: bộ nhớ của Terraform về những gì nó đã tạo. |

Cả bài là một vòng lặp. Trên mỗi mũi tên là kết quả bạn sẽ thấy:

```mermaid
flowchart LR
  W["viết main.tf<br/>env=dev"] --> I["init<br/>local v2.9.1<br/>random v3.9.1"]
  I --> P["plan<br/>2 to add"]
  P --> A["apply<br/>tạo shop.txt<br/>tên funky-guinea"]
  A -- "sửa: env=dev → staging" --> P2["plan<br/>1 to add, 1 to destroy"]
  P2 --> A2["apply<br/>file được viết lại"]
  A2 --> D["destroy<br/>2 destroyed"]
```

## 1. Viết một file và tải provider về

**Input.** Tạo thư mục rỗng `tf-hello`, lưu đoạn sau thành `main.tf`. File khai báo hai resource: một tên shop ngẫu nhiên gồm hai từ, và một file chứa tên đó.

```hcl
terraform {
  required_providers {
    local  = { source = "hashicorp/local" }
    random = { source = "hashicorp/random" }
  }
}

resource "random_pet" "name" {
  length = 2
}

resource "local_file" "config" {
  filename = "${path.module}/shop.txt"
  content  = "shop=${random_pet.name.id}\nenv=dev\n"
}

output "shop_name" {
  value = random_pet.name.id
}
```

**Code.**

```bash
terraform init
```

**Output:**

```text
Initializing the backend...
Initializing provider plugins...
- Finding latest version of hashicorp/local...
- Finding latest version of hashicorp/random...
- Installing hashicorp/local v2.9.1...
- Installed hashicorp/local v2.9.1 (signed by HashiCorp)
- Installing hashicorp/random v3.9.1...
- Installed hashicorp/random v3.9.1 (signed by HashiCorp)
Terraform has created a lock file .terraform.lock.hcl to record the provider
selections it made above. …

Terraform has been successfully initialized!
```

**Để ý:** file chỉ nói *cái gì cần tồn tại*, không nói *tạo bằng cách nào*. Terraform tự tính thứ tự: tạo tên trước, vì file có tham chiếu tới `random_pet.name.id`.

## 2. Plan rồi apply: file xuất hiện

**Code.**

```bash
terraform plan
terraform apply      # type yes at the prompt
cat shop.txt
terraform plan       # run it again with no edits
```

**Output** (đã cắt bớt các dòng hash trong plan):

```text
  # local_file.config will be created
  + resource "local_file" "config" {
      + content              = (known after apply)
      + filename             = "./shop.txt"
…
  # random_pet.name will be created
  + resource "random_pet" "name" {
      + length    = 2
…
Plan: 2 to add, 0 to change, 0 to destroy.

random_pet.name: Creating...
random_pet.name: Creation complete after 0s [id=funky-guinea]
local_file.config: Creating...
local_file.config: Creation complete after 0s [id=24ed388ca2ecb2ba8d16d5f420c98fe415cf246e]

Apply complete! Resources: 2 added, 0 changed, 0 destroyed.

Outputs:

shop_name = "funky-guinea"

shop=funky-guinea
env=dev

No changes. Your infrastructure matches the configuration.
```

**Để ý:** lần `plan` thứ hai báo `No changes`. Không sửa gì mà chạy lại thì Terraform không làm gì cả. Tính chất này gọi là **idempotent**. Nhờ nó, pipeline chạy lại Terraform nhiều lần vẫn an toàn. Tên shop trên máy khác sẽ khác, vì là tên ngẫu nhiên.

## 3. Đổi một giá trị: plan cho thấy diff

**Input.** Lúc này có ba nguồn sự thật đang lệch nhau:

```mermaid
flowchart LR
  C["main.tf (mong muốn)<br/>env=staging"] --> P{"terraform plan"}
  S["terraform.tfstate (bộ nhớ)<br/>env=dev"] --> P
  R["shop.txt (thực tế)<br/>env=dev"] --> P
  P -- "-/+ thay local_file.config<br/>random_pet giữ nguyên" --> O["Plan: 1 to add,<br/>1 to destroy"]
```

**Code.** Sửa `main.tf` để dòng content kết thúc bằng `env=staging\n`, rồi chạy:

```bash
terraform plan
terraform apply      # type yes
cat shop.txt
```

**Output** (đã cắt hash):

```text
random_pet.name: Refreshing state... [id=funky-guinea]
local_file.config: Refreshing state... [id=24ed388ca2ecb2ba8d16d5f420c98fe415cf246e]

Terraform used the selected providers to generate the following execution
plan. Resource actions are indicated with the following symbols:
-/+ destroy and then create replacement

Terraform will perform the following actions:

  # local_file.config must be replaced
-/+ resource "local_file" "config" {
      ~ content              = <<-EOT # forces replacement
            shop=funky-guinea
          - env=dev
          + env=staging
        EOT
…
        # (3 unchanged attributes hidden)
    }

Plan: 1 to add, 0 to change, 1 to destroy.

local_file.config: Destroying... [id=24ed388ca2ecb2ba8d16d5f420c98fe415cf246e]
local_file.config: Destruction complete after 0s
local_file.config: Creating...
local_file.config: Creation complete after 0s [id=610d0172df0da6df1727208c2f860475c196f9af]

Apply complete! Resources: 1 added, 0 changed, 1 destroyed.

shop=funky-guinea
env=staging
```

**Để ý:** `-/+` nghĩa là xoá cái cũ rồi tạo cái mới. Với một file text thì vô hại. Với database thì đó là mất dữ liệu, nên gặp dòng nào bắt đầu bằng dấu trừ thì dừng lại đọc kỹ.

## 4. Destroy: dọn sạch

**Code.**

```bash
terraform destroy    # type yes
ls
```

**Output** (đã cắt bớt):

```text
Plan: 0 to add, 0 to change, 2 to destroy.
…
local_file.config: Destroying... [id=610d0172df0da6df1727208c2f860475c196f9af]
local_file.config: Destruction complete after 0s
random_pet.name: Destroying... [id=funky-guinea]
random_pet.name: Destruction complete after 0s

Destroy complete! Resources: 2 destroyed.
main.tf
terraform.tfstate
terraform.tfstate.backup
```

**Để ý:** `shop.txt` đã bị xoá, còn `main.tf` vẫn nằm đó. Chạy lại `terraform apply` là có lại y như cũ, chỉ khác tên ngẫu nhiên.

## Lỗi hay gặp: tự tay sửa file mà Terraform đang quản lý

Giả sử sau bước 3, ai đó tự thêm dòng `env=prod` vào `shop.txt`, rồi chạy `terraform destroy`.

```text
random_pet.name: Refreshing state... [id=positive-magpie]
local_file.config: Refreshing state... [id=a9a7b01ef0f740263501ca2d91e5bf1916f69eb3]
…
Plan: 0 to add, 0 to change, 1 to destroy.
…
Destroy complete! Resources: 1 destroyed.

$ cat shop.txt
shop=positive-magpie
env=staging
env=prod
```

Provider `local` thấy nội dung file không còn khớp nên bỏ file ra khỏi state. Destroy vì thế bỏ qua nó, và file vẫn nằm trên đĩa. **Cách sửa:** mọi thay đổi đều đi qua `main.tf`. Sửa tay như vậy gọi là *drift*, cách phát hiện drift nằm ở Phần 10.

## Tóm tắt

- File Terraform khai báo cái gì cần tồn tại. `plan` cho xem trước, `apply` làm cho đúng như vậy, `destroy` xoá đi.
- Không sửa gì mà chạy lại thì nhận `No changes`: Terraform có tính idempotent.
- Nhớ các ký hiệu: `+` tạo, `~` sửa tại chỗ, `-/+` thay mới, `-` xoá.

**Thử ngay:** đổi `length = 2` thành `length = 3` trong `random_pet`. Trước khi chạy `plan`, đoán xem có bao nhiêu resource bị thay mới. Sau đó chạy để kiểm tra.

## Tự kiểm tra

1. Bạn chạy `terraform apply` hai lần liên tiếp, không sửa gì. Lần thứ hai làm gì?
2. Ở bước 3, bạn đã thay đổi nguồn nào trong ba nguồn mà `plan` so sánh?

<details><summary>Xem đáp án</summary>

1. Không làm gì. Plan báo `No changes`, vì file trên đĩa đã khớp với `main.tf`.
2. Chỉ `main.tf`, tức trạng thái mong muốn. State và file trên đĩa vẫn ghi `env=dev`, và khoảng lệch đó chính là diff mà plan in ra.

</details>

## Lộ trình phía trước

| Phần | Tiêu đề | Học xong bạn làm được |
|---|---|---|
| 1 | Tạo, sửa và xoá resource đầu tiên | chạy trọn vòng lặp trên máy mình (bài này) |
| 2 | Những resource đầu tiên, từng dòng | đọc các block HCL và tham chiếu giữa chúng |
| 3 | State: bộ nhớ của Terraform | xem và sửa state bằng các lệnh state |
| 4 | Đọc plan & vòng đời resource | nhận ra dòng plan làm mất dữ liệu và chặn nó |
| 5 | Remote state & làm việc theo team | đưa state ra khỏi laptop, có khoá |
| 6 | Variables, Outputs & Multi-Environment | chạy dev và prod từ cùng một bộ code |
| 7 | Module: abstraction đúng cách | biết lúc nào nên tách module và ghim version |
| 8 | Workflow PR: plan là artifact review | review plan ngay trong pull request |
| 9 | CI/CD cho hạ tầng | apply từ pipeline mà không lưu key cloud |
| 10 | Import đồ cũ & chống drift | đưa resource tạo tay vào quản lý, bắt drift theo lịch |
| 11 | Testing, policy & guardrails cho IaC | chặn thay đổi sai trước khi nó được tạo ra |
| 12 | Pattern IaC, CDK/Pulumi & hồi kết | tổ chức repo và so Terraform với CDK, Pulumi |

Ai đã dùng Terraform hằng ngày có thể bắt đầu từ Phần 5.

**Đọc thêm:** vì sao dựng cloud bằng click chuột thành nợ kỹ thuật, và khác biệt giữa declarative với script imperative, được tóm tắt ở series AWS Phần 11. Container bắt đầu ở Docker & Kubernetes Phần 1.

*Bài tiếp theo — Phần 2: Những resource đầu tiên, từng dòng.*
