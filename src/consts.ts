export const SITE_URL = 'https://tantm.github.io';
export const SITE_TITLE = 'Tan Thai';
export const SITE_TAGLINE = 'Notes on Data, AI & Software Engineering';
export const SITE_DESCRIPTION =
  'Personal blog of Thái Minh Tân — Data & AI Platform Lead. Notes and lessons on data engineering, AI/agentic systems, software architecture and modern tooling.';
export const AUTHOR = 'Thái Minh Tân';
export const AUTHOR_TITLE = 'Data & AI Platform Lead';
export const GITHUB_URL = 'https://github.com/tantm';
export const AVATAR = '/images/tan-thai.jpg';

// Category chính của blog — thêm chủ đề mới ở đây (trang /categories + topics tự cập nhật)
export interface CategoryMeta {
  name: string;
  slug: string;
  icon: string;
  description: { en: string; vi: string };
}

export const CATEGORY_META: CategoryMeta[] = [
  {
    name: 'Data',
    slug: 'data',
    icon: 'data',
    description: {
      en: 'Data platforms, lakehouse, pipelines, streaming & governance.',
      vi: 'Data platform, lakehouse, pipeline, streaming & governance.',
    },
  },
  {
    name: 'AI',
    slug: 'ai',
    icon: 'ai',
    description: {
      en: 'GenAI, agentic systems, RAG, MLOps & evaluation.',
      vi: 'GenAI, hệ thống agentic, RAG, MLOps & evaluation.',
    },
  },
  {
    name: 'Architecture',
    slug: 'architecture',
    icon: 'architecture',
    description: {
      en: 'System design patterns and trade-offs from real delivery.',
      vi: 'Pattern thiết kế hệ thống và trade-off từ dự án thật.',
    },
  },
  {
    name: 'Developer',
    slug: 'developer',
    icon: 'developer',
    description: {
      en: 'Tooling, workflows and productivity — including AI-assisted development.',
      vi: 'Tooling, workflow và năng suất — gồm cả lập trình với AI.',
    },
  },
  {
    name: 'Cloud',
    slug: 'cloud',
    icon: 'cloud',
    description: {
      en: 'AWS and cloud engineering — services, IaC, security and cost.',
      vi: 'AWS và cloud engineering — services, IaC, security và cost.',
    },
  },
  {
    name: 'DevOps',
    slug: 'devops',
    icon: 'devops',
    description: {
      en: 'Containers, Kubernetes, Terraform, CI/CD — shipping and running software reliably.',
      vi: 'Container, Kubernetes, Terraform, CI/CD — ship và vận hành phần mềm tin cậy.',
    },
  },
];

export const CATEGORIES = CATEGORY_META.map((c) => c.name);

// Series — các chuỗi bài dạng khoá học có lộ trình (bài 1→n).
// Bài viết gắn vào series qua frontmatter `series: <slug>` + `part: <n>`.
export interface SeriesMeta {
  slug: string;
  name: { en: string; vi: string };
  icon: string;
  category: string;
  plannedParts: number;
  description: { en: string; vi: string };
  /* Title dự kiến từng phần (1-based) — phần chưa publish hiện "coming soon" trên trang series */
  parts: { en: string; vi: string }[];
}

export const SERIES_META: SeriesMeta[] = [
  {
    slug: 'cs-foundations',
    name: {
      en: 'CS Foundations',
      vi: 'CS Foundations — 4 năm đại học CNTT chắt lọc',
    },
    icon: 'grad',
    category: 'Developer',
    plannedParts: 12,
    description: {
      en: 'A 4-year IT degree distilled: the computer science fundamentals you will keep using for the rest of your career.',
      vi: 'Chắt lọc 4 năm đại học CNTT: những nền tảng computer science bạn sẽ dùng suốt sự nghiệp.',
    },
    parts: [
      { en: 'CS Foundations in 10 Minutes: Follow One Order Through Every Layer', vi: 'Nền tảng CS trong 10 phút: theo một đơn hàng đi qua từng tầng' },
      { en: 'How Computers Run Your Code: Count the Instructions Python Executes', vi: 'Máy tính chạy code của bạn ra sao: đếm số lệnh Python thực thi' },
      { en: 'Hash Index: Turn a One-Second Join into Two Milliseconds', vi: 'Hash index: biến phép join mất một giây thành hai mili giây' },
      { en: 'Big-O by Counting: Double the Input, Read the Ratio', vi: 'Big-O bằng cách đếm: nhân đôi input, đọc tỷ lệ' },
      { en: 'Too Many Open Files: Cause a File-Descriptor Leak, Then Fix It', vi: 'Too many open files: tự gây leak file descriptor rồi sửa nó' },
      { en: 'See an HTTP Request Byte by Byte', vi: 'Nhìn tận mắt từng byte của một HTTP request' },
      { en: 'Databases: Make a Slow Query Fast with One Index', vi: 'Database: một index biến query chậm thành query nhanh' },
      { en: 'Concurrency: Five Sales, Counter Says One', vi: 'Concurrency: bán 5 món, bộ đếm chỉ ghi 1' },
      { en: 'Find the Commit That Broke It: a Test Plus git bisect run', vi: 'Tìm commit làm hỏng code: một test và git bisect run' },
      { en: 'Design Patterns: Replace an if/elif Chain with a Strategy Dict', vi: 'Design pattern: thay chuỗi if/elif bằng một strategy dict' },
      { en: 'Security Basics Every Developer Ships With', vi: 'Security cơ bản mọi developer phải có' },
      { en: 'From School Project to Production System', vi: 'Từ đồ án đến hệ thống production' },
    ],
  },
  {
    slug: 'de-roadmap',
    name: {
      en: 'Data Engineer Roadmap',
      vi: 'Lộ trình Data Engineer',
    },
    icon: 'route',
    category: 'Data',
    plannedParts: 14,
    description: {
      en: 'From junior to senior in four stages: SQL & modeling, batch pipelines, streaming at scale, and senior craft.',
      vi: 'Từ junior đến senior qua 4 giai đoạn: SQL & modeling, batch pipeline, streaming ở quy mô lớn, và tư duy senior.',
    },
    parts: [
      { en: 'The Data Engineer Roadmap: Your First Pipeline, from Messy CSV to One Answer', vi: 'Lộ trình Data Engineer: pipeline đầu tiên, từ file CSV lộn xộn đến một câu trả lời' },
      { en: 'SQL for Data Engineers: Find the Top Customer in Each Country', vi: 'SQL cho Data Engineer: tìm khách mua nhiều nhất ở mỗi nước' },
      { en: 'Python for Data Engineers: a Daily Job You Can Safely Re-run', vi: 'Python cho Data Engineer: job hằng ngày chạy lại bao nhiêu lần cũng được' },
      { en: 'Data Modeling: Turn Six App Tables into a Star Schema', vi: 'Data modeling: biến sáu bảng của app thành một star schema' },
      { en: 'Bronze, Silver, Gold: Build a Three-Layer Warehouse in SQLite', vi: 'Bronze, silver, gold: dựng warehouse ba lớp bằng SQLite' },
      { en: 'ETL vs ELT: Copy Only What Changed, Every Night', vi: 'ETL vs ELT: mỗi đêm chỉ chép phần đã thay đổi' },
      { en: "Apache Spark: When Pandas Isn't Enough", vi: 'Apache Spark: khi pandas không còn đủ' },
      { en: 'Orchestration with Airflow: DAGs Done Right', vi: 'Orchestration với Airflow: viết DAG tử tế' },
      { en: 'Data Lake & Lakehouse: Parquet, Iceberg, Delta', vi: 'Data lake & lakehouse: Parquet, Iceberg, Delta' },
      { en: 'Streaming Foundations with Kafka', vi: 'Nền tảng streaming với Kafka' },
      { en: 'Stream Processing: Flink & Friends', vi: 'Stream processing: Flink và bạn bè' },
      { en: 'Data Quality & Testing: Trust Your Pipelines', vi: 'Data quality & testing: tin được pipeline của mình' },
      { en: 'Governance, Catalog & Infra for Data Teams', vi: 'Governance, catalog & hạ tầng cho data team' },
      { en: 'Thinking Like a Senior Data Engineer', vi: 'Tư duy như một Senior Data Engineer' },
    ],
  },
  {
    slug: 'ai-roadmap',
    name: {
      en: 'AI Engineer Roadmap',
      vi: 'Lộ trình AI Engineer',
    },
    icon: 'compass',
    category: 'AI',
    plannedParts: 14,
    description: {
      en: 'From software engineer to production AI builder: just-enough theory, then LLM engineering — RAG, agents, evals, LLMOps.',
      vi: 'Từ software engineer đến người xây AI production: lý thuyết vừa đủ, rồi LLM engineering — RAG, agents, evals, LLMOps.',
    },
    parts: [
      { en: 'The AI Engineer Roadmap: A Model Is a Function With Numbers You Tune', vi: 'Lộ trình AI Engineer: model là một hàm có những con số bạn chỉnh' },
      { en: 'The Minimum Math for ML: Fit a Line by Hand with Gradient Descent', vi: 'Toán tối thiểu cho ML: tự viết gradient descent để fit một đường thẳng' },
      { en: 'Python ML Stack: Same Seed, Same Score, Every Run', vi: 'Python ML stack: cùng seed, cùng điểm số, chạy bao nhiêu lần cũng vậy' },
      { en: 'ML Fundamentals: Catch Overfitting With Your Own Eyes', vi: 'ML fundamentals: tận mắt thấy overfitting' },
      { en: 'Deep Learning with PyTorch, Practically', vi: 'Deep learning với PyTorch, thực dụng' },
      { en: 'Transformers & Attention, Demystified', vi: 'Transformer & attention, giải ảo' },
      { en: 'How LLMs Work: Tokens, Context, Sampling', vi: 'LLM hoạt động thế nào: token, context, sampling' },
      { en: 'Prompt Engineering as an Engineering Discipline', vi: 'Prompt engineering như một kỷ luật kỹ thuật' },
      { en: 'RAG: Retrieval-Augmented Generation Done Right', vi: 'RAG: làm Retrieval-Augmented Generation tử tế' },
      { en: 'AI Agents: Tool Use, Planning, Orchestration', vi: 'AI Agents: tool use, planning, orchestration' },
      { en: "Fine-tuning & LoRA: When Prompting Isn't Enough", vi: 'Fine-tuning & LoRA: khi prompt không còn đủ' },
      { en: 'Evals & Observability for LLM Apps', vi: 'Evals & observability cho LLM apps' },
      { en: 'LLMOps: Serving, Cost & Latency', vi: 'LLMOps: serving, cost & latency' },
      { en: 'Senior AI Engineer: Architecture, Security, Responsibility', vi: 'Senior AI Engineer: kiến trúc, security, trách nhiệm' },
    ],
  },
  {
    slug: 'aws-zero-to-advanced',
    name: {
      en: 'AWS from Zero to Advanced',
      vi: 'AWS từ cơ bản đến nâng cao',
    },
    icon: 'cloud',
    category: 'Cloud',
    plannedParts: 16,
    description: {
      en: '200+ services, four tiers, one path: the twenty AWS services that matter, learned in the order that compounds.',
      vi: '200+ services, 4 tier, 1 lộ trình: 20 AWS services đáng học, theo thứ tự bồi đắp lẫn nhau.',
    },
    parts: [
      { en: 'The AWS Map: 200 Services, 20 That Matter', vi: 'Bản đồ AWS: 200 services, 20 cái đáng học' },
      { en: 'IAM: Identity Is the New Perimeter', vi: 'IAM: identity là vành đai bảo mật mới' },
      { en: 'EC2 Fundamentals: Your First Server', vi: 'EC2 căn bản: server đầu tiên của bạn' },
      { en: 'S3 Deep Dive: More Than File Storage', vi: 'S3 chuyên sâu: hơn cả chỗ chứa file' },
      { en: 'VPC Networking Without the Headache', vi: 'VPC networking không đau đầu' },
      { en: 'RDS, Aurora & DynamoDB: Picking a Database', vi: 'RDS, Aurora & DynamoDB: chọn database' },
      { en: 'Lambda & API Gateway: Serverless in Practice', vi: 'Lambda & API Gateway: serverless thực chiến' },
      { en: 'ECS, Fargate & ECR: Containers on AWS', vi: 'ECS, Fargate & ECR: chạy container trên AWS' },
      { en: 'SQS, SNS & EventBridge: Decoupling Systems', vi: 'SQS, SNS & EventBridge: tách rời hệ thống' },
      { en: 'CloudWatch & X-Ray: See Your System', vi: 'CloudWatch & X-Ray: nhìn thấy hệ thống của bạn' },
      { en: 'Infrastructure as Code: Terraform on AWS', vi: 'Infrastructure as Code: Terraform trên AWS' },
      { en: 'AWS Security Beyond IAM: KMS, Secrets, Guardrails', vi: 'AWS security vượt khỏi IAM: KMS, Secrets, guardrails' },
      { en: 'AWS for Data: Glue, Athena, Kinesis, Redshift', vi: 'AWS cho Data: Glue, Athena, Kinesis, Redshift' },
      { en: 'AWS for AI: Bedrock & SageMaker', vi: 'AWS cho AI: Bedrock & SageMaker' },
      { en: 'Well-Architected: Designing Real Systems', vi: 'Well-Architected: thiết kế hệ thống thật' },
      { en: 'AWS Cost Optimization & the Cert Path', vi: 'Tối ưu chi phí AWS & lộ trình cert' },
    ],
  },
  {
    slug: 'dp-architectures',
    name: {
      en: 'Data Platform Architectures',
      vi: 'Các kiến trúc Data Platform',
    },
    icon: 'architecture',
    category: 'Architecture',
    plannedParts: 14,
    description: {
      en: 'Warehouse, lakehouse, streaming, mesh, small data, multi-tenant — every major data platform architecture, and how to choose for your constraints.',
      vi: 'Warehouse, lakehouse, streaming, mesh, small data, multi-tenant — các trường phái kiến trúc data platform lớn, và cách chọn theo ràng buộc của bạn.',
    },
    parts: [
      { en: 'The Data Platform Architecture Map', vi: 'Bản đồ các kiến trúc Data Platform' },
      { en: 'The Classic Data Warehouse, Still Undefeated', vi: 'Data Warehouse cổ điển, vẫn chưa bị hạ bệ' },
      { en: 'Lake, Warehouse, Lakehouse: the Convergence', vi: 'Lake, Warehouse, Lakehouse: cuộc hội tụ' },
      { en: 'Lambda vs Kappa: Batch & Streaming Architectures', vi: 'Lambda vs Kappa: kiến trúc batch & streaming' },
      { en: 'Real-time Analytics: the OLAP Serving Layer', vi: 'Real-time analytics: tầng OLAP serving' },
      { en: 'Event-Driven Data: CDC & the Outbox', vi: 'Data hướng sự kiện: CDC & Outbox' },
      { en: 'Data Mesh: Promise, Price, Reality', vi: 'Data Mesh: lời hứa, cái giá, thực tế' },
      { en: 'The Small Data Architecture (Most Companies Are Small Data)', vi: 'Kiến trúc Small Data (đa số công ty là small data)' },
      { en: 'Multi-tenant Analytics: One Platform, Many Customers', vi: 'Analytics multi-tenant: một platform, nhiều khách hàng' },
      { en: 'Data Platforms in Regulated Industries', vi: 'Data platform trong ngành có kiểm soát' },
      { en: 'The AI-Ready Data Platform', vi: 'Data platform sẵn sàng cho AI' },
      { en: 'Architecting for Cost: FinOps Patterns', vi: 'Thiết kế theo chi phí: pattern FinOps' },
      { en: 'Migration Architectures: Legacy to Modern Without Falling', vi: 'Kiến trúc migration: từ legacy sang modern không ngã' },
      { en: 'Choosing Your Architecture: a Decision Framework', vi: 'Chọn kiến trúc: một decision framework' },
    ],
  },
  {
    slug: 'docker-k8s',
    name: {
      en: 'Docker & Kubernetes',
      vi: 'Docker & Kubernetes: từ container đến orchestration',
    },
    icon: 'devops',
    category: 'DevOps',
    plannedParts: 12,
    description: {
      en: 'Hands-on containers course: from the container mental model to Kubernetes, deploy patterns and production choices.',
      vi: 'Khoá thực hành container: từ mental model tới Kubernetes, pattern deploy và lựa chọn production.',
    },
    parts: [
      { en: 'Your First Container: Same App, Laptop vs Docker', vi: 'Container đầu tiên: cùng một app, chạy trên laptop và trong Docker' },
      { en: 'A Container Is Just a Process', vi: 'Container chỉ là một process' },
      { en: "Building Images That Don't Embarrass You", vi: 'Build image không xấu hổ' },
      { en: 'Docker Compose: Your Local Environment as Code', vi: 'Docker Compose: môi trường local thành code' },
      { en: 'Registries, Tags & Container Best Practices', vi: 'Registry, tag & best practices' },
      { en: 'Why You Need an Orchestrator', vi: 'Vì sao cần một orchestrator' },
      { en: 'Kubernetes Core: Pod, Deployment, Service', vi: 'Kubernetes core: Pod, Deployment, Service' },
      { en: 'Config, Secrets & How Traffic Finds Your Pod', vi: 'Config, Secrets & traffic tìm Pod thế nào' },
      { en: 'State, Storage & Batch Jobs on K8s', vi: 'State, storage & batch job trên K8s' },
      { en: 'Deploy Patterns: Rolling, Blue-Green, Canary', vi: 'Pattern deploy: rolling, blue-green, canary' },
      { en: 'Managed Kubernetes & the ECS Question', vi: 'Managed Kubernetes & câu hỏi ECS' },
      { en: 'CI/CD, Security & Thinking in Containers', vi: 'CI/CD, security & tư duy container' },
    ],
  },
  {
    slug: 'terraform-iac',
    name: {
      en: 'Terraform & IaC in Practice',
      vi: 'Terraform & IaC thực chiến',
    },
    icon: 'stack',
    category: 'DevOps',
    plannedParts: 12,
    description: {
      en: 'A full Terraform course through the real life of a team: state, modules, environments, CI/CD, drift and policy.',
      vi: 'Khoá Terraform đầy đủ theo vòng đời thật của team: state, module, môi trường, CI/CD, drift và policy.',
    },
    parts: [
      { en: 'IaC & Terraform: Create, Change and Destroy Your First Resource', vi: 'IaC & Terraform: tạo, sửa và xoá resource đầu tiên' },
      { en: 'Your First Resources, Line by Line', vi: 'Những resource đầu tiên, từng dòng' },
      { en: "State: Terraform's Memory, Deep Dive", vi: 'State: bộ nhớ của Terraform, đào sâu' },
      { en: 'Reading Plans & Resource Lifecycle', vi: 'Đọc plan & vòng đời resource' },
      { en: 'Remote State & Working as a Team', vi: 'Remote state & làm việc theo team' },
      { en: 'Variables, Outputs & Multi-Environment', vi: 'Variables, outputs & đa môi trường' },
      { en: 'Modules: Abstraction Done Right', vi: 'Module: abstraction đúng cách' },
      { en: 'The PR Workflow: Plan as Review Artifact', vi: 'Workflow PR: plan là artifact review' },
      { en: 'CI/CD for Infrastructure', vi: 'CI/CD cho hạ tầng' },
      { en: 'Importing Legacy & Fighting Drift', vi: 'Import đồ cũ & chống drift' },
      { en: 'Testing, Policy & Guardrails for IaC', vi: 'Testing, policy & guardrails cho IaC' },
      { en: 'IaC Patterns, CDK/Pulumi & the Finale', vi: 'Pattern IaC, CDK/Pulumi & hồi kết' },
    ],
  },
  {
    slug: 'agent-patterns',
    name: { en: 'Agent Patterns from Scratch', vi: 'Agent patterns từ con số 0' },
    icon: 'ai',
    category: 'AI',
    plannedParts: 12,
    description: {
      en: 'Build every major agent pattern in plain Python with a scripted mock LLM: tool loop, routing, orchestrator-workers, evaluator loops, multi-agent handoff, long-running agents.',
      vi: 'Tự dựng từng agent pattern chính bằng Python thuần với mock LLM: tool loop, routing, orchestrator-workers, vòng evaluator, multi-agent handoff, agent chạy dài.',
    },
    parts: [
      { en: 'A 40-Line Agent: the Tool Loop', vi: 'Agent 40 dòng: vòng lặp gọi tool' },
      { en: 'Tool Schemas the Model Can\'t Misuse', vi: 'Tool schema để model không gọi sai' },
      { en: 'Prompt Chaining with Quality Gates', vi: 'Prompt chaining có cổng kiểm tra' },
      { en: 'Routing: Send Each Request to the Right Handler', vi: 'Routing: chuyển request đến đúng handler' },
      { en: 'Parallel Fan-Out and Voting', vi: 'Fan-out song song và bỏ phiếu' },
      { en: 'Orchestrator–Workers', vi: 'Orchestrator–workers' },
      { en: 'Evaluator–Optimizer Loops', vi: 'Vòng evaluator–optimizer' },
      { en: 'Why Agents Shouldn\'t Grade Themselves', vi: 'Vì sao agent không nên tự chấm bài mình' },
      { en: 'Multi-Agent: Supervisor vs Handoff', vi: 'Multi-agent: supervisor hay handoff' },
      { en: 'Planner–Executor with Replanning', vi: 'Planner–executor biết lập lại kế hoạch' },
      { en: 'Long-Running Agents: Reset and Handoff', vi: 'Agent chạy dài: reset context và bàn giao' },
      { en: 'Capstone: a Mini Deep-Research Agent', vi: 'Capstone: agent deep research thu nhỏ' },
    ],
  },
  {
    slug: 'agent-protocols',
    name: { en: 'Agent Protocols Hands-On: MCP, A2A, Skills', vi: 'Thực hành giao thức agent: MCP, A2A, Skills' },
    icon: 'stack',
    category: 'AI',
    plannedParts: 11,
    description: {
      en: 'Implement the 2026 agent protocols with the standard library: JSON-RPC, MCP (2026-07-28 spec), A2A agent cards, AG-UI event streams and SKILL.md progressive disclosure.',
      vi: 'Tự cài các giao thức agent năm 2026 bằng thư viện chuẩn: JSON-RPC, MCP (spec 2026-07-28), A2A agent card, AG-UI event stream và SKILL.md.',
    },
    parts: [
      { en: 'JSON-RPC 2.0 over stdio in 30 Lines', vi: 'JSON-RPC 2.0 qua stdio trong 30 dòng' },
      { en: 'Your First MCP Server: tools/list and tools/call', vi: 'MCP server đầu tiên: tools/list và tools/call' },
      { en: 'Discovery and Version Negotiation', vi: 'Discovery và thương lượng phiên bản' },
      { en: 'When the Server Needs to Ask: input_required', vi: 'Khi server cần hỏi lại: input_required' },
      { en: 'Long Jobs with the Tasks Extension', vi: 'Job dài với Tasks extension' },
      { en: 'Caching tools/list and Prompt-Cache Hits', vi: 'Cache tools/list và prompt cache' },
      { en: 'Code Execution Instead of Tool Calls', vi: 'Cho agent viết code thay vì gọi tool' },
      { en: 'MCP Apps: Tools that Return UI', vi: 'MCP Apps: tool trả về giao diện' },
      { en: 'A2A: Two Agents Talking', vi: 'A2A: hai agent nói chuyện với nhau' },
      { en: 'AG-UI: Streaming Agent Events to a UI', vi: 'AG-UI: stream sự kiện agent lên giao diện' },
      { en: 'Agent Skills: SKILL.md and Progressive Disclosure', vi: 'Agent Skills: SKILL.md và nạp dần' },
    ],
  },
  {
    slug: 'context-memory',
    name: { en: 'Context, Memory & Retrieval Engineering', vi: 'Context, memory và retrieval engineering' },
    icon: 'compass',
    category: 'AI',
    plannedParts: 12,
    description: {
      en: 'What goes into an agent\'s context window and why: token budgets, compaction, memory stores, BM25, hybrid search, reranking, GraphRAG and agentic RAG, all measured with real numbers.',
      vi: 'Cái gì nên vào context window của agent và vì sao: token budget, compaction, memory store, BM25, hybrid search, rerank, GraphRAG, agentic RAG, đo bằng số thật.',
    },
    parts: [
      { en: 'Where Your Tokens Go: a Context Budget', vi: 'Token đi đâu: lập ngân sách context' },
      { en: 'Context Rot: Needle in a Haystack', vi: 'Context rot: tìm kim đáy bể' },
      { en: 'Compaction vs Reset-and-Handoff', vi: 'Compaction hay reset và bàn giao' },
      { en: 'Working Memory: a Scratchpad with a Clearing Policy', vi: 'Working memory: scratchpad và luật dọn' },
      { en: 'Episodic Memory in SQLite', vi: 'Episodic memory bằng SQLite' },
      { en: 'Semantic Memory: Facts, Duplicates, Contradictions', vi: 'Semantic memory: fact, trùng lặp, mâu thuẫn' },
      { en: 'Procedural Memory: Saving Skills that Worked', vi: 'Procedural memory: lưu cách làm đã thành công' },
      { en: 'BM25 from Scratch', vi: 'BM25 từ con số 0' },
      { en: 'Hybrid Search with Reciprocal Rank Fusion', vi: 'Hybrid search với Reciprocal Rank Fusion' },
      { en: 'Reranking: Fix the Top 3', vi: 'Rerank: sửa lại top 3' },
      { en: 'GraphRAG in Miniature', vi: 'GraphRAG thu nhỏ' },
      { en: 'Agentic RAG and Cache-Friendly Prompts', vi: 'Agentic RAG và prompt thân thiện với cache' },
    ],
  },
  {
    slug: 'shipping-agents',
    name: { en: 'Shipping Agents: Evals, Observability, Security, Cost', vi: 'Đưa agent lên production: evals, observability, security, chi phí' },
    icon: 'devops',
    category: 'AI',
    plannedParts: 11,
    description: {
      en: 'The engineering that turns a demo agent into a production one: outcome and trajectory evals, LLM judges, traces, prompt-injection defense, permissions, sandboxing, human approval and cost control.',
      vi: 'Phần kỹ thuật biến agent demo thành agent production: eval kết quả và quỹ đạo, LLM judge, trace, chống prompt injection, phân quyền, sandbox, duyệt bởi người và kiểm soát chi phí.',
    },
    parts: [
      { en: 'Golden-Set Evals: pass@k vs pass^k', vi: 'Eval bằng golden set: pass@k và pass^k' },
      { en: 'Trajectory Evals: Check the Path, Not Just the Answer', vi: 'Trajectory eval: chấm cả đường đi' },
      { en: 'LLM-as-Judge, Calibrated', vi: 'LLM-as-judge có hiệu chỉnh' },
      { en: 'Catching a Reward-Hacked Benchmark', vi: 'Bắt benchmark bị gian lận điểm' },
      { en: 'Tracing an Agent Run', vi: 'Trace một lượt chạy agent' },
      { en: 'Prompt Injection from a Web Page', vi: 'Prompt injection từ trang web' },
      { en: 'Tool Permissions: Allow, Ask, Deny', vi: 'Phân quyền tool: cho, hỏi, cấm' },
      { en: 'Sandboxing Agent Code', vi: 'Sandbox code do agent sinh' },
      { en: 'Human-in-the-Loop Approval', vi: 'Người duyệt trong vòng lặp' },
      { en: 'Cost and Latency Engineering', vi: 'Tối ưu chi phí và độ trễ' },
      { en: 'Capstone: an Eval Gate in CI', vi: 'Capstone: cổng eval trong CI' },
    ],
  },
  {
    slug: 'ontology-engineers',
    name: { en: 'Ontology for Engineers: From Triples to Reasoning', vi: 'Ontology cho kỹ sư: từ triple đến suy luận' },
    icon: 'data',
    category: 'Data',
    plannedParts: 12,
    description: {
      en: 'Ontologies without the academic fog: triples, taxonomies, RDFS inference, SPARQL-style queries, OWL constraints, SHACL validation and RDF 1.2, built in plain Python first.',
      vi: 'Ontology không mù mờ học thuật: triple, taxonomy, suy luận RDFS, truy vấn kiểu SPARQL, ràng buộc OWL, validate SHACL và RDF 1.2, tự dựng bằng Python thuần trước.',
    },
    parts: [
      { en: 'Triples in Pure Python', vi: 'Triple bằng Python thuần' },
      { en: 'Taxonomy, Thesaurus, Ontology: What Each Can Answer', vi: 'Taxonomy, thesaurus, ontology: mỗi loại trả lời được gì' },
      { en: 'RDFS Inference by Hand', vi: 'Tự cài suy luận RDFS' },
      { en: 'Reading Turtle Files', vi: 'Đọc file Turtle' },
      { en: 'Graph Pattern Queries, SPARQL-Style', vi: 'Truy vấn mẫu đồ thị kiểu SPARQL' },
      { en: 'OWL Constraints: Inverse, Transitive, Functional', vi: 'Ràng buộc OWL: inverse, transitive, functional' },
      { en: 'Validating Data with SHACL Shapes', vi: 'Validate dữ liệu bằng SHACL shape' },
      { en: 'Statements About Statements: RDF 1.2', vi: 'Nói về một phát biểu: RDF 1.2' },
      { en: 'rdflib and Real SPARQL', vi: 'rdflib và SPARQL thật' },
      { en: 'schema.org and JSON-LD on Real Pages', vi: 'schema.org và JSON-LD trên trang web' },
      { en: 'Property Graphs vs RDF', vi: 'Property graph và RDF' },
      { en: 'Capstone: a Small Domain Ontology', vi: 'Capstone: ontology cho một miền nhỏ' },
    ],
  },
  {
    slug: 'semantic-layer',
    name: { en: 'Semantic Layer & Enterprise Ontology', vi: 'Semantic layer và ontology doanh nghiệp' },
    icon: 'route',
    category: 'Data',
    plannedParts: 11,
    description: {
      en: 'Define metrics once and stop the number arguments: semantic models compiled to SQL, join fan-out, data contracts, operational ontologies, catalogs, lineage, and the semantic layer as a tool for AI agents.',
      vi: 'Định nghĩa metric một lần, hết cãi nhau về con số: semantic model biên dịch ra SQL, fan-out khi join, data contract, ontology vận hành, catalog, lineage và semantic layer làm tool cho AI agent.',
    },
    parts: [
      { en: 'Why Three Queries Give Three Revenue Numbers', vi: 'Vì sao ba query cho ba con số doanh thu' },
      { en: 'A Semantic Model that Compiles to SQL', vi: 'Semantic model biên dịch ra SQL' },
      { en: 'Join Paths and the Fan-Out Trap', vi: 'Đường join và bẫy fan-out' },
      { en: 'Ratio Metrics and Time Grains', vi: 'Metric tỷ lệ và time grain' },
      { en: 'Exporting to an Open Interchange Format', vi: 'Xuất ra định dạng trao đổi mở' },
      { en: 'Data Contracts that Catch Breaking Changes', vi: 'Data contract bắt thay đổi phá vỡ' },
      { en: 'Operational Ontology: Objects, Links, Actions', vi: 'Ontology vận hành: object, link, action' },
      { en: 'The Catalog as a Graph: Impact Analysis', vi: 'Catalog dạng đồ thị: phân tích ảnh hưởng' },
      { en: 'Column-Level Lineage from SQL', vi: 'Lineage mức cột từ SQL' },
      { en: 'The Semantic Layer as an Agent Tool', vi: 'Semantic layer làm tool cho agent' },
      { en: 'Benchmark: Text-to-SQL vs Semantic Layer', vi: 'Benchmark: text-to-SQL và semantic layer' },
    ],
  },
  {
    slug: 'graphrag',
    name: { en: 'Knowledge Graphs + LLMs: GraphRAG from Scratch', vi: 'Knowledge graph + LLM: GraphRAG từ con số 0' },
    icon: 'architecture',
    category: 'AI',
    plannedParts: 12,
    description: {
      en: 'Build a knowledge-graph RAG pipeline step by step: ontology-first extraction, entity resolution, communities, local and global search, text-to-graph queries and grounded answers, with an eval at the end.',
      vi: 'Dựng pipeline RAG trên knowledge graph từng bước: trích xuất theo ontology, entity resolution, community, local/global search, truy vấn đồ thị từ câu hỏi, câu trả lời có dẫn chứng, và eval cuối khoá.',
    },
    parts: [
      { en: 'Why Vector RAG Misses Multi-Hop Questions', vi: 'Vì sao vector RAG trượt câu hỏi nhiều bước' },
      { en: 'Ontology First: an Extraction Schema', vi: 'Ontology trước: schema trích xuất' },
      { en: 'A Rule-Based Extractor Baseline', vi: 'Extractor dựa trên luật làm mốc' },
      { en: 'LLM Extraction with a Schema Validator', vi: 'Trích xuất bằng LLM có validator' },
      { en: 'Entity Resolution: Merge the Duplicates', vi: 'Entity resolution: gộp thực thể trùng' },
      { en: 'Community Detection and Summaries', vi: 'Phát hiện community và tóm tắt' },
      { en: 'Local vs Global Search', vi: 'Local search và global search' },
      { en: 'Lazy Indexing: Pay at Query Time', vi: 'Lazy indexing: trả phí lúc truy vấn' },
      { en: 'From Question to Graph Query', vi: 'Từ câu hỏi đến truy vấn đồ thị' },
      { en: 'Grounded Answers: Cite Every Claim', vi: 'Câu trả lời có dẫn chứng cho từng ý' },
      { en: 'A Hybrid Graph + Vector Store in DuckDB', vi: 'Store lai graph + vector trong DuckDB' },
      { en: 'Evaluating Vector, Graph and Hybrid RAG', vi: 'Đánh giá vector, graph và hybrid RAG' },
    ],
  },
];

export function getSeriesMeta(slug: string): SeriesMeta | undefined {
  return SERIES_META.find((s) => s.slug === slug);
}

// AdSense: điền client id (vd 'ca-pub-xxxxxxxx') để bật quảng cáo; để rỗng = tắt
export const ADSENSE_CLIENT = '';
