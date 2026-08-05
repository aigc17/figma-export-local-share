/**
 * [INPUT]: 依赖 scripts/lib 的项目、文件、参数与日期过滤能力，接收 Team ID 列表
 * [OUTPUT]: 对外提供 CLI 命令，将团队下全部项目折叠为 files.json
 * [POS]: scripts 的团队级清单入口，被 npm get-team-files 调用
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
/* eslint-disable */
const fs = require("node:fs");
const { getFiles, getProjects, parseArgs, filterFiles } = require("./lib");

const { ids: teamIds, filters } = parseArgs(process.argv.slice(2));

(async () => {
  const allFiles = [];
  const promises = [];

  for (const teamId of teamIds) {
    try {
      const { projects } = await getProjects(teamId);

      for (const project of projects) {
        const projectId = project.id;
        const projectFiles = getFiles(project.id).then((data) =>
          filterFiles(data, filters),
        );

        promises.push(projectFiles);

        const projectFilesData = await projectFiles;

        projectFilesData.id = projectId;
        projectFilesData.team_id = teamId;

        console.log(projectFilesData);

        allFiles.push(projectFilesData);
      }
    } catch (error) {
      throw error;
    }
  }

  Promise.all(promises).then(() => {
    fs.writeFileSync(__dirname + "/../files.json", JSON.stringify(allFiles));
  });
})();
