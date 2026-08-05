/**
 * [INPUT]: 依赖 scripts/lib 的文件、参数与日期过滤能力，接收 Project ID 列表
 * [OUTPUT]: 对外提供 CLI 命令，将指定项目折叠为 files.json
 * [POS]: scripts 的项目级清单入口，被 npm get-project-files 调用
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
/* eslint-disable */
const fs = require("node:fs");
const { getFiles, parseArgs, filterFiles } = require("./lib");

const { ids: projectIds, filters } = parseArgs(process.argv.slice(2));

(async () => {
  const allFiles = [];

  for (const projectId of projectIds) {
    try {
      let files = await getFiles(projectId);

      files = filterFiles(files, filters);

      files.id = projectId;

      console.log(files);

      allFiles.push(files);
    } catch (error) {
      throw error;
    }
  }

  fs.writeFileSync(__dirname + "/../files.json", JSON.stringify(allFiles));
})();
