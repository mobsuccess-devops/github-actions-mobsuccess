// Pure helpers of the "Cruft Human Todo" check: see lib/actions/cruftHumanTodo.js

exports.CRUFT_BOT_BRANCH = "mobsuccessbot/updater-cruft";
exports.FAILURE_MESSAGE = "Il y a des choses à faire par un humain";

// A cruft template flags a change as "to be done by a human" by adding a file
// under {{cookiecutter.project_name}}/.cruft-human-todo/ (rendered in the
// project as .cruft-human-todo/<YYYY-MM-DD>-<slug>.md). Any file at any depth
// under that folder counts. The template may live in a sub-directory
// (.cruft.json "directory"), hence the optional prefix.
const HUMAN_TODO_PATH = /^(?:.+\/)?\{\{[^/]*\}\}\/\.cruft-human-todo\/.+$/;

exports.isHumanTodoPath = function isHumanTodoPath(path) {
  return HUMAN_TODO_PATH.test(path);
};

// Cruft updates opened by ms-bot (policy updater "cruft", always on this
// branch of the repository itself) are the ones Maximus merges on its own:
// only those must wait for a human. Other ms-bot pull requests never run
// cruft update, and a fork can name its branch the same way (it gets no
// secrets and Maximus does not adopt it).
exports.isCruftBotPullRequest = function isCruftBotPullRequest(pullRequest) {
  const headRepository = pullRequest?.head?.repo?.full_name;
  return (
    pullRequest?.head?.ref === exports.CRUFT_BOT_BRANCH &&
    Boolean(headRepository) &&
    headRepository === pullRequest?.base?.repo?.full_name
  );
};

// .cruft.json "template" is either git@github.com:owner/repo.git or
// https://github.com/owner/repo(.git)
exports.parseTemplateRepository = function parseTemplateRepository(template) {
  const match = String(template || "")
    .trim()
    .match(
      /^(?:git@github\.com:|(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/
    );
  if (!match) {
    return null;
  }
  return { owner: match[1], repo: match[2] };
};

// Paths present in the template tree at `to` but not at `from`
exports.getAddedHumanTodoPaths = function getAddedHumanTodoPaths({
  fromPaths,
  toPaths,
}) {
  const before = new Set(fromPaths.filter(exports.isHumanTodoPath));
  return toPaths
    .filter(exports.isHumanTodoPath)
    .filter((path) => !before.has(path))
    .sort();
};

const fileName = (path) => path.split("/").pop();
const todoPath = (path) =>
  `.cruft-human-todo/${path.split("/.cruft-human-todo/").pop()}`;

// Title = the first "# " heading of the todo (removed from its body), or the
// file name when there is none
const splitTodo = ({ path, content }) => {
  const lines = (content || "").trim().split("\n");
  const index = lines.findIndex((line) => /^#\s+\S/.test(line.trim()));
  if (index === -1) {
    return { title: fileName(path), body: lines.join("\n") };
  }
  return {
    title: lines[index].trim().replace(/^#\s+/, ""),
    body: lines
      .filter((_, i) => i !== index)
      .join("\n")
      .trim(),
  };
};

exports.renderSummary = function renderSummary({
  templateRepository: { owner, repo },
  from,
  to,
  todos,
}) {
  const range = `https://github.com/${owner}/${repo}/compare/${from}...${to}`;
  const lines = [
    `## ${exports.FAILURE_MESSAGE}`,
    "",
    `Cette mise à jour cruft (template [${owner}/${repo}](${range}), \`${from.slice(
      0,
      7
    )}\` → \`${to.slice(0, 7)}\`) contient ${
      todos.length
    } tâche(s) qu'un humain doit faire :`,
    "",
  ];
  for (const todo of todos) {
    const { title, body } = splitTodo(todo);
    lines.push(`### ${title}`, "", `\`${todoPath(todo.path)}\``, "", body, "");
  }
  lines.push(
    "### Que faire ?",
    "",
    "1. Dans une PR à toi, lance `cruft update` et fais ces tâches à la main.",
    "2. Merge ta PR.",
    "3. Ensuite seulement, ferme cette PR ms-bot (la fermer avant fait revenir une nouvelle PR cruft à l'heure suivante).",
    "",
    "Ne supprime pas les fichiers `.cruft-human-todo/` pour faire passer ce check : il lit le template, pas cette PR.",
    ""
  );
  return lines.join("\n");
};
