const fs = require("fs");
const os = require("os");
const path = require("path");
const { checkCruftHumanTodo } = require("./cruftHumanTodo");

const TEMPLATE =
  "git@github.com:mobsuccess-devops/cookiecutter-aws-chalice-python-microservice.git";
const TODO =
  "{{cookiecutter.project_name}}/.cruft-human-todo/2026-12-04-mcp-route.md";

const encode = (text) => ({
  content: Buffer.from(text).toString("base64"),
  encoding: "base64",
});

const notFound = () => Object.assign(new Error("Not Found"), { status: 404 });

// Consumer repository: .cruft.json per ref
const consumerOctokit = (cruftByRef) => ({
  repos: {
    getContent: jest.fn(async ({ ref }) => {
      if (!cruftByRef[ref]) {
        throw notFound();
      }
      return { data: encode(JSON.stringify(cruftByRef[ref])) };
    }),
  },
});

// Template repository: file contents per commit
const templateOctokit = (filesBySha) => ({
  git: {
    getTree: jest.fn(async ({ tree_sha: sha }) => {
      if (!filesBySha[sha]) {
        throw notFound();
      }
      return {
        data: {
          truncated: false,
          tree: Object.keys(filesBySha[sha]).map((p) => ({
            path: p,
            type: "blob",
          })),
        },
      };
    }),
  },
  repos: {
    getContent: jest.fn(async ({ path: p, ref }) => ({
      data: encode(filesBySha[ref][p]),
    })),
  },
});

const pullRequest = ({
  login = "ms-bot",
  ref = "mobsuccessbot/updater-cruft",
} = {}) => ({
  user: { login },
  base: {
    sha: "base",
    repo: { owner: { login: "mobsuccess-devops" }, name: "lcm-microservice" },
  },
  head: { sha: "head", ref },
});

const cruft = {
  base: { template: TEMPLATE, commit: "from" },
  head: { template: TEMPLATE, commit: "to" },
};

const template = {
  from: { "{{cookiecutter.project_name}}/app.py": "" },
  to: {
    "{{cookiecutter.project_name}}/app.py": "",
    [TODO]: "# Brancher la route MCP\n\nAjoute la route dans app.py.\n",
  },
};

const log = () => {};

describe("checkCruftHumanTodo", () => {
  test("flags a ms-bot cruft update that adds a human todo, and writes the summary", async () => {
    const summaryPath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "cruft-")),
      "summary.md"
    );
    const result = await checkCruftHumanTodo({
      pullRequest: pullRequest(),
      octokit: consumerOctokit(cruft),
      templateOctokit: templateOctokit(template),
      summaryPath,
      log,
    });
    expect(result.flagged).toBe(true);
    expect(result.todos.map(({ path: p }) => p)).toEqual([TODO]);
    const summary = fs.readFileSync(summaryPath, "utf8");
    expect(summary).toContain("Il y a des choses à faire par un humain");
    expect(summary).toContain("### Brancher la route MCP");
    expect(summary).toContain("Ajoute la route dans app.py.");
  });

  test("a human doing the same cruft update passes, without reading the template", async () => {
    const templateClient = templateOctokit(template);
    const result = await checkCruftHumanTodo({
      pullRequest: pullRequest({
        login: "nicolasotmani",
        ref: "chore/cruft-update",
      }),
      octokit: consumerOctokit(cruft),
      templateOctokit: templateClient,
      log,
    });
    expect(result.flagged).toBe(false);
    expect(templateClient.git.getTree).not.toHaveBeenCalled();
  });

  test("a ms-bot cruft update without human todo passes", async () => {
    const result = await checkCruftHumanTodo({
      pullRequest: pullRequest(),
      octokit: consumerOctokit(cruft),
      templateOctokit: templateOctokit({
        from: template.from,
        to: { ...template.from, "{{cookiecutter.project_name}}/new.py": "" },
      }),
      log,
    });
    expect(result.flagged).toBe(false);
  });

  test("a todo already in the old template is not flagged again", async () => {
    const result = await checkCruftHumanTodo({
      pullRequest: pullRequest(),
      octokit: consumerOctokit(cruft),
      templateOctokit: templateOctokit({ from: template.to, to: template.to }),
      log,
    });
    expect(result.flagged).toBe(false);
  });

  test("an unchanged template commit passes without reading the template", async () => {
    const templateClient = templateOctokit(template);
    const result = await checkCruftHumanTodo({
      pullRequest: pullRequest(),
      octokit: consumerOctokit({ base: cruft.base, head: cruft.base }),
      templateOctokit: templateClient,
      log,
    });
    expect(result.flagged).toBe(false);
    expect(templateClient.git.getTree).not.toHaveBeenCalled();
  });

  test("a merge group passes", async () => {
    const result = await checkCruftHumanTodo({
      pullRequest: undefined,
      mergeGroup: { head_sha: "x" },
      octokit: consumerOctokit({}),
      templateOctokit: null,
      log,
    });
    expect(result.flagged).toBe(false);
  });

  test("a ms-bot pull request without .cruft.json passes", async () => {
    const result = await checkCruftHumanTodo({
      pullRequest: pullRequest({
        ref: "mobsuccessbot/workflow-cruft-human-todo",
      }),
      octokit: consumerOctokit({}),
      templateOctokit: null,
      log,
    });
    expect(result.flagged).toBe(false);
  });

  test("a cruft update fails closed when .cruft.json cannot be read", async () => {
    await expect(
      checkCruftHumanTodo({
        pullRequest: pullRequest(),
        octokit: consumerOctokit({ base: cruft.base }),
        templateOctokit: templateOctokit(template),
        log,
      })
    ).rejects.toThrow(/No .cruft.json on the head/);
  });

  test("a ms-bot cruft update fails closed without a template token", async () => {
    await expect(
      checkCruftHumanTodo({
        pullRequest: pullRequest(),
        octokit: consumerOctokit(cruft),
        templateOctokit: null,
        log,
      })
    ).rejects.toThrow(/Refusing to pass without having checked/);
  });

  test("a ms-bot cruft update fails closed when the template cannot be read", async () => {
    await expect(
      checkCruftHumanTodo({
        pullRequest: pullRequest(),
        octokit: consumerOctokit(cruft),
        templateOctokit: templateOctokit({}),
        log,
      })
    ).rejects.toThrow(/Cannot read the cruft template/);
  });

  test("a ms-bot cruft update fails closed on a truncated template tree", async () => {
    const client = templateOctokit(template);
    client.git.getTree = jest.fn(async () => ({
      data: { truncated: true, tree: [] },
    }));
    await expect(
      checkCruftHumanTodo({
        pullRequest: pullRequest(),
        octokit: consumerOctokit(cruft),
        templateOctokit: client,
        log,
      })
    ).rejects.toThrow(/truncated/);
  });
});
