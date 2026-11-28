// Skill taxonomy and curated learning resources.
// Links point at official docs/tutorials. Hour figures are rough estimates for a first pass.

export const SKILL_GROUPS = {
  Languages: ['JavaScript', 'TypeScript', 'Python', 'Go', 'Rust', 'Java', 'Kotlin', 'Swift', 'C#', 'C++', 'Ruby', 'PHP', 'SQL'],
  Frameworks: ['React', 'Vue', 'Svelte', 'Next.js', 'Node.js', 'Django', 'Flask', 'Rails', 'Laravel', 'Tokio', 'Tailwind CSS', 'GraphQL'],
  Platform: ['Docker', 'Kubernetes', 'PostgreSQL', 'Git', 'Terraform'],
  Craft: ['Documentation', 'Testing', 'UI Design', 'Accessibility'],
};

export const SKILLS = Object.values(SKILL_GROUPS).flat();
export const DOMAINS = ['web', 'developer-tools', 'data', 'ai-ml', 'devops', 'mobile', 'security', 'education', 'games', 'systems'];
export const TYPES = ['code', 'docs', 'design', 'testing'];
export const GOALS = ['portfolio', 'learn', 'hired', 'give-back'];

const canon = new Map(SKILLS.map((s) => [s.toLowerCase(), s]));
const aliases = { js: 'JavaScript', ts: 'TypeScript', golang: 'Go', 'c++': 'C++', csharp: 'C#', 'c#': 'C#', nextjs: 'Next.js', node: 'Node.js', nodejs: 'Node.js', tailwind: 'Tailwind CSS', postgres: 'PostgreSQL', k8s: 'Kubernetes', docs: 'Documentation' };

export function canonicalSkill(name) {
  const k = String(name).trim().toLowerCase();
  return canon.get(k) ?? aliases[k] ?? String(name).trim();
}

const r = (title, url, hours) => ({ title, url, hours });

export const RESOURCES = {
  JavaScript: [r('The Modern JavaScript Tutorial', 'https://javascript.info/', 6)],
  TypeScript: [r('TypeScript Handbook', 'https://www.typescriptlang.org/docs/handbook/intro.html', 3)],
  Python: [r('The Python Tutorial', 'https://docs.python.org/3/tutorial/', 5)],
  Go: [r('A Tour of Go', 'https://go.dev/tour/', 3)],
  Rust: [r('The Rust Programming Language (the book)', 'https://doc.rust-lang.org/book/', 10)],
  Java: [r('Learn Java (dev.java)', 'https://dev.java/learn/', 8)],
  Kotlin: [r('Kotlin getting started', 'https://kotlinlang.org/docs/getting-started.html', 4)],
  Swift: [r('The Swift Programming Language', 'https://docs.swift.org/swift-book/', 6)],
  'C#': [r('A tour of C#', 'https://learn.microsoft.com/dotnet/csharp/tour-of-csharp/', 4)],
  'C++': [r('Learn C++', 'https://www.learncpp.com/', 12)],
  Ruby: [r('Ruby in twenty minutes', 'https://www.ruby-lang.org/en/documentation/quickstart/', 1)],
  PHP: [r('PHP: Getting started', 'https://www.php.net/manual/en/getting-started.php', 3)],
  SQL: [r('SQLBolt interactive lessons', 'https://sqlbolt.com/', 3)],
  React: [r('React: Learn', 'https://react.dev/learn', 5)],
  Vue: [r('Vue tutorial', 'https://vuejs.org/tutorial/', 3)],
  Svelte: [r('Svelte tutorial', 'https://svelte.dev/tutorial', 3)],
  'Next.js': [r('Next.js Learn', 'https://nextjs.org/learn', 5)],
  'Node.js': [r('Node.js: Learn', 'https://nodejs.org/en/learn', 3)],
  Django: [r('Django tutorial', 'https://docs.djangoproject.com/en/stable/intro/tutorial01/', 4)],
  Flask: [r('Flask tutorial', 'https://flask.palletsprojects.com/en/stable/tutorial/', 3)],
  Rails: [r('Getting started with Rails', 'https://guides.rubyonrails.org/getting_started.html', 5)],
  Laravel: [r('Laravel documentation', 'https://laravel.com/docs', 5)],
  Tokio: [r('Tokio tutorial', 'https://tokio.rs/tokio/tutorial', 3)],
  'Tailwind CSS': [r('Tailwind CSS docs', 'https://tailwindcss.com/docs', 2)],
  GraphQL: [r('Introduction to GraphQL', 'https://graphql.org/learn/', 2)],
  Docker: [r('Docker get started', 'https://docs.docker.com/get-started/', 3)],
  Kubernetes: [r('Kubernetes basics', 'https://kubernetes.io/docs/tutorials/kubernetes-basics/', 4)],
  PostgreSQL: [r('PostgreSQL tutorial', 'https://www.postgresql.org/docs/current/tutorial.html', 4)],
  Git: [r('Pro Git (first chapters)', 'https://git-scm.com/book/en/v2', 3)],
  Terraform: [r('Terraform tutorials', 'https://developer.hashicorp.com/terraform/tutorials', 4)],
  Documentation: [r('Write the Docs guide', 'https://www.writethedocs.org/guide/', 2)],
  Testing: [r('Testing Library docs', 'https://testing-library.com/docs/', 2)],
  Accessibility: [r('MDN: Accessibility', 'https://developer.mozilla.org/docs/Learn_web_development/Core/Accessibility', 3)],
  'UI Design': [r('web.dev: Learn Design', 'https://web.dev/learn/design', 3)],
};

// Language names GitHub reports -> catalog skills
export const GITHUB_LANGUAGE_MAP = {
  JavaScript: 'JavaScript', TypeScript: 'TypeScript', Python: 'Python', Go: 'Go', Rust: 'Rust', Java: 'Java', Kotlin: 'Kotlin',
  Swift: 'Swift', 'C#': 'C#', 'C++': 'C++', Ruby: 'Ruby', PHP: 'PHP', Svelte: 'Svelte', Vue: 'Vue', Dockerfile: 'Docker',
  HCL: 'Terraform', PLpgSQL: 'PostgreSQL', TSQL: 'SQL',
};
