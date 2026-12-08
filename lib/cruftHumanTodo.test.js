const fs = require("fs");
const path = require("path");
const {
  isHumanTodoPath,
  isCruftBotPullRequest,
  parseTemplateRepository,
  getAddedHumanTodoPaths,
  renderSummary,
} = require("./cruftHumanTodo");

describe("cruft human todo", () => {
  test.each([
    "{{cookiecutter.project_name}}/.cruft-human-todo/2026-12-04-mcp-route.md",
    "{{ cookiecutter.project_slug }}/.cruft-human-todo/x.md",
    "templates/{{cookiecutter.project_name}}/.cruft-human-todo/x.md",
    "{{cookiecutter.project_name}}/.cruft-human-todo/sub/x.md",
    "{{cookiecutter.project_name}}/.cruft-human-todo/a/b/.gitkeep",
  ])("%s is a human todo", (todoPath) => {
    expect(isHumanTodoPath(todoPath)).toBe(true);
  });

  test.each([
    ".cruft-human-todo/x.md",
    "{{cookiecutter.project_name}}/app/.cruft-human-todo/x.md",
    "{{cookiecutter.project_name}}/.cruft-human-todo",
    "{{cookiecutter.project_name}}/README.md",
  ])("%s is not a human todo", (todoPath) => {
    expect(isHumanTodoPath(todoPath)).toBe(false);
  });

  const repo = (fullName) => ({ full_name: fullName });
  const pr = (login, ref, headRepository = "o/r", baseRepository = "o/r") => ({
    user: { login },
    head: { ref, repo: headRepository && repo(headRepository) },
    base: { repo: repo(baseRepository) },
  });
  test.each([
    [
      "ms-bot on the cruft branch",
      pr("ms-bot", "mobsuccessbot/updater-cruft"),
      true,
    ],
    [
      "someone on the cruft branch, same repo",
      pr("someone", "mobsuccessbot/updater-cruft"),
      true,
    ],
    [
      "a fork with the cruft branch name",
      pr("someone", "mobsuccessbot/updater-cruft", "fork/r"),
      false,
    ],
    [
      "the cruft branch from a deleted fork",
      pr("someone", "mobsuccessbot/updater-cruft", null),
      false,
    ],
    ["another ms-bot branch", pr("ms-bot", "mobsuccessbot/workflow-x"), false],
    ["a human cruft update", pr("someone", "chore/cruft-update"), false],
    ["renovate", pr("renovate[bot]", "renovate/x"), false],
    ["no pull request", undefined, false],
  ])("isCruftBotPullRequest: %s → %s", (_, pullRequest, expected) => {
    expect(isCruftBotPullRequest(pullRequest)).toBe(expected);
  });

  test.each([
    [
      "git@github.com:mobsuccess-devops/cookiecutter-aws-chalice-python-microservice.git",
      "mobsuccess-devops",
      "cookiecutter-aws-chalice-python-microservice",
    ],
    [
      "https://github.com/mobsuccess-devops/cookiecutter-aws-chalice-python-microservice",
      "mobsuccess-devops",
      "cookiecutter-aws-chalice-python-microservice",
    ],
    ["https://github.com/owner/repo.git", "owner", "repo"],
    ["ssh://git@github.com/owner/repo.git", "owner", "repo"],
  ])("parses template %s", (template, owner, repo) => {
    expect(parseTemplateRepository(template)).toEqual({ owner, repo });
  });

  test.each([undefined, "", "gh:owner/repo", "https://gitlab.com/owner/repo"])(
    "does not parse template %s",
    (template) => {
      expect(parseTemplateRepository(template)).toBe(null);
    }
  );

  test("only todos absent from the old template are added", () => {
    const old =
      "{{cookiecutter.project_name}}/.cruft-human-todo/2026-01-01-a.md";
    const added =
      "{{cookiecutter.project_name}}/.cruft-human-todo/2026-12-04-b.md";
    expect(
      getAddedHumanTodoPaths({
        fromPaths: [old, "{{cookiecutter.project_name}}/app.py"],
        toPaths: [
          old,
          added,
          "{{cookiecutter.project_name}}/app.py",
          "{{cookiecutter.project_name}}/new.py",
        ],
      })
    ).toEqual([added]);
  });

  test("summary lists each todo with its title and content", () => {
    const summary = renderSummary({
      templateRepository: { owner: "o", repo: "t" },
      from: "f5bbec5aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      to: "6fe63cdbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      todos: [
        {
          path:
            "{{cookiecutter.project_name}}/.cruft-human-todo/2026-12-04-mcp.md",
          content: "# Brancher la route MCP\n\nAjoute la route dans app.py.\n",
        },
        {
          path:
            "{{cookiecutter.project_name}}/.cruft-human-todo/2026-12-05-no-title.md",
          content: "Pas de titre.",
        },
      ],
    });
    expect(summary).toContain("## Il y a des choses à faire par un humain");
    expect(summary).toContain("`f5bbec5` → `6fe63cd`");
    expect(summary).toContain("### Brancher la route MCP");
    expect(summary).not.toContain("\n# Brancher la route MCP");
    expect(summary).toContain("Ajoute la route dans app.py.");
    expect(summary).toContain("### 2026-12-05-no-title.md");
    expect(summary).toContain("`.cruft-human-todo/2026-12-04-mcp.md`");
  });

  test("the sample workflow job is named Cruft Human Todo", () => {
    // github-mobsuccess-policy makes the job required only when the injected
    // workflow literally contains `name: "Cruft Human Todo"`
    const workflow = fs.readFileSync(
      path.join(__dirname, "../sample/workflows/cruft-human-todo.yml"),
      "utf8"
    );
    expect(workflow).toContain('name: "Cruft Human Todo"');
    expect(workflow).not.toMatch(/^\s+paths:/m);
  });
});
