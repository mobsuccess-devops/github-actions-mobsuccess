const fs = require("fs");
const os = require("os");
const path = require("path");
const { checkCruftHumanTodo } = require("./cruftHumanTodo");

const TEMPLATE =
  "git@github.com:mobsuccess-devops/cookiecutter-aws-chalice-python-microservice.git";
const TODO =
  "{{cookiecutter.project_name}}/.cruft-human-todo/2026-12-04-mcp-route.md";
const NESTED_TODO =
  "{{cookiecutter.project_name}}/.cruft-human-todo/2026-12-05/steps.md";

const encode = (text) => ({
  content: Buffer.from(text).toString("base64"),
  encoding: "base64",
});

const notFound = () => Object.assign(new Error("Not Found"), { status: 404 });

// Consumer repository: .cruft.json per ref, merge base of base...head
const consumerOctokit = (cruftByRef, { mergeBase = "mergebase" } = {}) => ({
  repos: {
    compareCommits: jest.fn(async () => ({
      data: { merge_base_commit: { sha: mergeBase } },
    })),
    getContent: jest.fn(async ({ ref }) => {
      if (!cruftByRef[ref]) {
        throw notFound();
      }
      return { data: encode(JSON.stringify(cruftByRef[ref])) };
    }),
  },
});

// Template repository: file contents per commit, compare status
const templateOctokit = (filesBySha, { status = "ahead" } = {}) => ({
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
    compareCommits: jest.fn(async ({ base, head }) => {
      if (!filesBySha[base] || !filesBySha[head]) {
        throw notFound();
      }
      return { data: { status } };
    }),
    getContent: jest.fn(async ({ path: p, ref }) => ({
      data: encode(filesBySha[ref][p]),
    })),
  },
});

const REPOSITORY = "mobsuccess-devops/lcm-microservice";

const pullRequest = ({
  login = "ms-bot",
  ref = "mobsuccessbot/updater-cruft",
  headRepository = REPOSITORY,
} = {}) => ({
  user: { login },
  base: {
    sha: "base",
    repo: {
      owner: { login: "mobsuccess-devops" },
      name: "lcm-microservice",
      full_name: REPOSITORY,
    },
  },
  head: { sha: "head", ref, repo: { full_name: headRepository } },
});

const cruft = {
  mergebase: { template: TEMPLATE, commit: "from" },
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

  test("flags a todo in a sub-folder of .cruft-human-todo/", async () => {
    const result = await checkCruftHumanTodo({
      pullRequest: pullRequest(),
      octokit: consumerOctokit(cruft),
      templateOctokit: templateOctokit({
        from: template.from,
        to: { ...template.from, [NESTED_TODO]: "Faire les étapes." },
      }),
      log,
    });
    expect(result.flagged).toBe(true);
    expect(result.summary).toContain("`.cruft-human-todo/2026-12-05/steps.md`");
  });

  test("reads the base .cruft.json at the merge base, not at the base tip", async () => {
    // master already moved to "to" (e.g. a human did the update), the branch
    // still starts from "from"
    const octokit = consumerOctokit({ ...cruft, base: cruft.head });
    const result = await checkCruftHumanTodo({
      pullRequest: pullRequest(),
      octokit,
      templateOctokit: templateOctokit(template),
      log,
    });
    expect(result.flagged).toBe(true);
    expect(octokit.repos.getContent).toHaveBeenCalledWith(
      expect.objectContaining({ ref: "mergebase" })
    );
    expect(octokit.repos.getContent).not.toHaveBeenCalledWith(
      expect.objectContaining({ ref: "base" })
    );
  });

  test.each([
    ["a human", { login: "nicolasotmani", ref: "chore/cruft-update" }],
    [
      "another ms-bot pull request",
      { login: "ms-bot", ref: "mobsuccessbot/workflow-cruft-human-todo" },
    ],
    [
      "a fork with the cruft updater branch name",
      {
        login: "someone",
        ref: "mobsuccessbot/updater-cruft",
        headRepository: "someone/lcm-microservice",
      },
    ],
  ])(
    "%s passes without reading anything, even with the same cruft update",
    async (_, author) => {
      const octokit = consumerOctokit(cruft);
      const templateClient = templateOctokit(template);
      const result = await checkCruftHumanTodo({
        pullRequest: pullRequest(author),
        octokit,
        templateOctokit: templateClient,
        log,
      });
      expect(result.flagged).toBe(false);
      expect(octokit.repos.getContent).not.toHaveBeenCalled();
      expect(templateClient.git.getTree).not.toHaveBeenCalled();
    }
  );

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

  test("a cruft update whose template commit was put back fails", async () => {
    const templateClient = templateOctokit(template);
    await expect(
      checkCruftHumanTodo({
        pullRequest: pullRequest(),
        octokit: consumerOctokit({
          mergebase: cruft.mergebase,
          head: cruft.mergebase,
        }),
        templateOctokit: templateClient,
        log,
      })
    ).rejects.toThrow(/is the same on the merge base and the head/);
    expect(templateClient.git.getTree).not.toHaveBeenCalled();
  });

  test.each(["behind", "diverged", "identical"])(
    "a cruft update whose template range is %s fails",
    async (status) => {
      await expect(
        checkCruftHumanTodo({
          pullRequest: pullRequest(),
          octokit: consumerOctokit(cruft),
          templateOctokit: templateOctokit(template, { status }),
          log,
        })
      ).rejects.toThrow(/is not ahead of/);
    }
  );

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

  test("a cruft update fails closed when .cruft.json cannot be read", async () => {
    await expect(
      checkCruftHumanTodo({
        pullRequest: pullRequest(),
        octokit: consumerOctokit({ mergebase: cruft.mergebase }),
        templateOctokit: templateOctokit(template),
        log,
      })
    ).rejects.toThrow(/No .cruft.json on the head/);
  });

  test("a cruft update fails closed when the merge base cannot be found", async () => {
    const octokit = consumerOctokit(cruft);
    octokit.repos.compareCommits = jest.fn(async () => {
      throw notFound();
    });
    await expect(
      checkCruftHumanTodo({
        pullRequest: pullRequest(),
        octokit,
        templateOctokit: templateOctokit(template),
        log,
      })
    ).rejects.toThrow(/Cannot find the merge base/);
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
    ).rejects.toThrow(/Cannot compare/);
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
