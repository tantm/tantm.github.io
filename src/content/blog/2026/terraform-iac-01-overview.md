---
title: 'IaC & Terraform: Create, Change and Destroy Your First Resource'
description: 'A 15-minute first lesson with no cloud account: write one Terraform file, preview every change with plan, change one value, read the diff, then destroy it all. Real output at every step, plus a map of the 12-part series.'
date: 2026-08-05
category: DevOps
tags: [terraform-iac, terraform, devops]
lang: en
translationKey: terraform-iac-01
series: terraform-iac
part: 1
cover: images/s12-p01-hero.png
---

This first lesson runs the whole Terraform loop on your laptop: write, init, plan, apply, change, destroy. Nothing touches a cloud account, so it is free and safe. You need Terraform installed (this post uses 1.14) and a terminal.

## What you will build

A folder where Terraform creates a small config file, rewrites it when you change one value, and deletes it on request. This is the plan you will read in step 3, trimmed:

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

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Infrastructure as Code (IaC)** | Servers, buckets and files described in text files you keep in git. |
| **Provider** | A plugin that knows how to create one kind of thing. Here: `local` (files) and `random` (names). |
| **Resource** | One thing Terraform manages, such as `local_file.config`. |
| **Plan** | A preview of what Terraform will create, change or destroy. Nothing happens yet. |
| **State** | The file `terraform.tfstate`: Terraform's memory of what it already built. |

The whole lesson is one loop. Each arrow carries the result you will see:

```mermaid
flowchart LR
  W["write main.tf<br/>env=dev"] --> I["init<br/>local v2.9.1<br/>random v3.9.1"]
  I --> P["plan<br/>2 to add"]
  P --> A["apply<br/>shop.txt created<br/>name funky-guinea"]
  A -- "edit: env=dev → staging" --> P2["plan<br/>1 to add, 1 to destroy"]
  P2 --> A2["apply<br/>file rewritten"]
  A2 --> D["destroy<br/>2 destroyed"]
```

## 1. Write one file and download the providers

**Input.** Make an empty folder `tf-hello` and save this as `main.tf`. It declares two resources: a random two-word shop name, and a file that contains it.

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

**Notice:** the file says *what should exist*, not *how to create it*. Terraform works out the order itself: the name first, because the file refers to `random_pet.name.id`.

## 2. Plan, then apply: the file appears

**Code.**

```bash
terraform plan
terraform apply      # type yes at the prompt
cat shop.txt
terraform plan       # run it again with no edits
```

**Output** (plan hashes trimmed):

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

**Notice:** the second `plan` says `No changes`. Running Terraform again when nothing changed does nothing. That property is called **idempotent**, and it is why a pipeline can re-run Terraform safely. Your shop name will differ, since it is random.

## 3. Change one value: plan shows the diff

**Input.** Three versions of the truth now disagree:

```mermaid
flowchart LR
  C["main.tf (desired)<br/>env=staging"] --> P{"terraform plan"}
  S["terraform.tfstate (memory)<br/>env=dev"] --> P
  R["shop.txt (reality)<br/>env=dev"] --> P
  P -- "-/+ replace local_file.config<br/>random_pet untouched" --> O["Plan: 1 to add,<br/>1 to destroy"]
```

**Code.** Edit `main.tf` so the content line ends in `env=staging\n`, then:

```bash
terraform plan
terraform apply      # type yes
cat shop.txt
```

**Output** (hashes trimmed):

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

**Notice:** `-/+` means delete, then create a new one. For a text file that is harmless. For a database it means data loss, so stop and read every plan line that starts with a minus.

## 4. Destroy: leave nothing behind

**Code.**

```bash
terraform destroy    # type yes
ls
```

**Output** (trimmed):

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

**Notice:** `shop.txt` is gone, but `main.tf` stays. Run `terraform apply` again and you get the same setup back, with a new random name.

## Common mistake: editing the managed file by hand

Suppose that after step 3 you append `env=prod` to `shop.txt` yourself, then run `terraform destroy`.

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

The `local` provider saw the content no longer matched and dropped the file from state. Destroy then left it on disk. **Fix:** change things only through `main.tf`. A hand edit is called *drift*, and Part 10 covers how to detect it.

## Recap

- Terraform files declare what should exist. `plan` previews, `apply` makes it so, `destroy` removes it.
- Re-running with no edits gives `No changes`: Terraform is idempotent.
- Read the symbols: `+` create, `~` update, `-/+` replace, `-` destroy.

**Try it:** change `length = 2` to `length = 3` in `random_pet`. Before you run `plan`, guess how many resources will be replaced. Then check.

## Check yourself

1. You run `terraform apply` twice in a row without editing anything. What does the second run do?
2. Which of the three inputs to `plan` did you change in step 3?

<details><summary>See answers</summary>

1. Nothing. The plan says `No changes`, because the file already matches `main.tf`.
2. Only `main.tf`, the desired state. State and the file on disk still said `env=dev`, and that gap is the diff the plan printed.

</details>

## The road ahead

| Part | Title | You will be able to |
|---|---|---|
| 1 | Create, Change and Destroy Your First Resource | run the full loop on your laptop (this post) |
| 2 | Your First Resources, Line by Line | read HCL blocks and the references between them |
| 3 | State: Terraform's Memory, Deep Dive | inspect and repair state with the state commands |
| 4 | Reading Plans & Resource Lifecycle | spot the plan line that destroys data and guard against it |
| 5 | Remote State & Working as a Team | move state off your laptop, with locking |
| 6 | Variables, Outputs & Multi-Environment | run dev and prod from the same code |
| 7 | Modules: Abstraction Done Right | decide when to extract a module, and pin its version |
| 8 | The PR Workflow: Plan as Review Artifact | review a plan inside a pull request |
| 9 | CI/CD for Infrastructure | apply from a pipeline without stored cloud keys |
| 10 | Importing Legacy & Fighting Drift | adopt hand-built resources and catch drift on a schedule |
| 11 | Testing, Policy & Guardrails for IaC | block bad changes before they exist |
| 12 | IaC Patterns, CDK/Pulumi & the Finale | structure repos and compare Terraform with CDK and Pulumi |

Already use Terraform daily? Start at Part 5.

**Read more:** why click-built cloud setups become technical debt, and declarative versus imperative scripts, are summed up in AWS Part 11. Containers start in Docker & Kubernetes Part 1.

*Next — Part 2: Your First Resources, Line by Line.*
