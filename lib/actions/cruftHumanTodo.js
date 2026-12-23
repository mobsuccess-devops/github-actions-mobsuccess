const fs = require("fs");
const {
  isCruftBotPullRequest,
  parseTemplateRepository,
  getAddedHumanTodoPaths,
  renderSummary,
} = require("../cruftHumanTodo");

const decodeContent = ({ content, encoding }) =>
  Buffer.from(content, encoding || "base64").toString("utf8");

async function readCruftJson(octokit, { owner, repo, ref }) {
  let data;
  try {
    ({ data } = await octokit.repos.getContent({
      owner,
      repo,
      path: ".cruft.json",
      ref,
    }));
  } catch (e) {
    if (e.status === 404) {
      return null;
    }
    throw new Error(
      `Cannot read .cruft.json of ${owner}/${repo} at ${ref}: ${e.message}. Refusing to pass without having checked.`
    );
  }
  try {
    return JSON.parse(decodeContent(data));
  } catch (e) {
    throw new Error(
      `Cannot parse .cruft.json of ${owner}/${repo} at ${ref}: ${e.message}. Refusing to pass without having checked.`
    );
  }
}

async function listTemplatePaths(templateOctokit, { owner, repo, sha }) {
  let data;
  try {
    ({ data } = await templateOctokit.git.getTree({
      owner,
      repo,
      tree_sha: sha,
      recursive: "true",
    }));
  } catch (e) {
    throw new Error(
      `Cannot read the cruft template ${owner}/${repo} at ${sha}: ${e.message}. Refusing to pass without having checked.`
    );
  }
  if (data.truncated) {
    throw new Error(
      `The tree of the cruft template ${owner}/${repo} at ${sha} is truncated. Refusing to pass without having checked.`
    );
  }
  return data.tree
    .filter(({ type }) => type === "blob")
    .map(({ path }) => path);
}

async function readTemplateFile(templateOctokit, { owner, repo, path, ref }) {
  try {
    const { data } = await templateOctokit.repos.getContent({
      owner,
      repo,
      path,
      ref,
    });
    return decodeContent(data);
  } catch (e) {
    throw new Error(
      `Cannot read ${path} in the cruft template ${owner}/${repo} at ${ref}: ${e.message}. Refusing to pass without having checked.`
    );
  }
}

async function getMergeBase(octokit, { owner, repo, base, head }) {
  try {
    const { data } = await octokit.repos.compareCommits({
      owner,
      repo,
      base,
      head,
      per_page: 1,
    });
    return data.merge_base_commit.sha;
  } catch (e) {
    throw new Error(
      `Cannot find the merge base of ${base}...${head} in ${owner}/${repo}: ${e.message}. Refusing to pass without having checked.`
    );
  }
}

async function getTemplateRangeStatus(
  templateOctokit,
  { owner, repo, from, to }
) {
  try {
    const { data } = await templateOctokit.repos.compareCommits({
      owner,
      repo,
      base: from,
      head: to,
      per_page: 1,
    });
    return data.status;
  } catch (e) {
    throw new Error(
      `Cannot compare ${from}...${to} in the cruft template ${owner}/${repo}: ${e.message}. Refusing to pass without having checked.`
    );
  }
}

// Fails a ms-bot cruft update PR (branch mobsuccessbot/updater-cruft) whose
// template range adds a file under {{cookiecutter.project_name}}/.cruft-human-todo/:
// Maximus must not merge it, a human has to do the update.
// The range goes from the .cruft.json "commit" at the merge base of the PR
// (what the branch was updated from) to the one on its head, and the added
// files come from the template itself, so deleting the rendered
// .cruft-human-todo/ files from the PR does not help. The head commit is
// controlled by the branch, so the range must move forward in the template:
// a rollback (same commit, or not "ahead") fails.
exports.checkCruftHumanTodo = async function checkCruftHumanTodo({
  pullRequest,
  mergeGroup,
  octokit,
  templateOctokit,
  summaryPath,
  log = console.log,
}) {
  if (mergeGroup || !pullRequest) {
    log("Not a pull request (merge group or push): nothing to check.");
    return { flagged: false };
  }
  if (!isCruftBotPullRequest(pullRequest)) {
    log(
      `Pull request by ${pullRequest.user?.login} on ${pullRequest.head?.ref}: not a ms-bot cruft update, nothing to check.`
    );
    return { flagged: false };
  }

  const {
    base: {
      sha: baseSha,
      repo: {
        owner: { login: owner },
        name: repo,
      },
    },
    head: { sha: headSha },
  } = pullRequest;

  const mergeBase = await getMergeBase(octokit, {
    owner,
    repo,
    base: baseSha,
    head: headSha,
  });
  const baseCruft = await readCruftJson(octokit, {
    owner,
    repo,
    ref: mergeBase,
  });
  const headCruft = await readCruftJson(octokit, { owner, repo, ref: headSha });
  // The cruft updater branch always has a .cruft.json on both sides: a
  // missing one means we could not read it, not that there is none
  if (!baseCruft || !headCruft) {
    throw new Error(
      `No .cruft.json on the ${
        baseCruft ? "head" : "merge base"
      } of this cruft update pull request. Refusing to pass without having checked.`
    );
  }
  const from = baseCruft.commit;
  const to = headCruft.commit;
  if (!from || !to) {
    throw new Error(
      `.cruft.json has no "commit" on the merge base or the head of the pull request. Refusing to pass without having checked.`
    );
  }
  // The updater never opens a cruft update without a template change
  if (from === to) {
    throw new Error(
      `The .cruft.json template commit (${from}) is the same on the merge base and the head of this cruft update pull request: the update was rolled back or the branch is outdated. Refusing to pass without having checked.`
    );
  }

  const templateRepository = parseTemplateRepository(headCruft.template);
  if (!templateRepository) {
    throw new Error(
      `Unsupported cruft template “${headCruft.template}” (only GitHub repositories are supported). Refusing to pass without having checked.`
    );
  }
  if (!templateOctokit) {
    throw new Error(
      `No token to read the cruft template ${templateRepository.owner}/${templateRepository.repo}. Refusing to pass without having checked.`
    );
  }

  log(
    `Cruft update of ${templateRepository.owner}/${templateRepository.repo}: ${from} → ${to} (merge base ${mergeBase})`
  );
  const rangeStatus = await getTemplateRangeStatus(templateOctokit, {
    ...templateRepository,
    from,
    to,
  });
  if (rangeStatus !== "ahead") {
    throw new Error(
      `The template commit ${to} is not ahead of ${from} (compare status: ${rangeStatus}): the cruft update moves the template backwards. Refusing to pass without having checked.`
    );
  }
  const [fromPaths, toPaths] = await Promise.all([
    listTemplatePaths(templateOctokit, { ...templateRepository, sha: from }),
    listTemplatePaths(templateOctokit, { ...templateRepository, sha: to }),
  ]);
  const addedPaths = getAddedHumanTodoPaths({ fromPaths, toPaths });
  if (!addedPaths.length) {
    log("The template range adds no .cruft-human-todo/ file.");
    return { flagged: false };
  }

  const todos = [];
  for (const path of addedPaths) {
    todos.push({
      path,
      content: await readTemplateFile(templateOctokit, {
        ...templateRepository,
        path,
        ref: to,
      }),
    });
  }
  const summary = renderSummary({ templateRepository, from, to, todos });
  log(summary);
  if (summaryPath) {
    fs.appendFileSync(summaryPath, summary);
  }
  return { flagged: true, todos, summary };
};
