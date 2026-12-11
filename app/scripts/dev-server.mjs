// `tauri dev`가 앱을 띄우기 전에 부르는 것. 화면 개발 서버(Vite)를 켠다.
//
// AALIB_PROFILE로 앱을 둘 띄우면 두 번째 `tauri dev`도 이것을 부르는데,
// Vite는 한 프로젝트에 하나만 뜬다. 이미 떠 있으면 그것을 같이 쓰고 끝낸다.
import { spawn } from "node:child_process";
import net from "node:net";
import process from "node:process";
import { fileURLToPath } from "node:url";

const PORT = 1420;

function alreadyServing() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "localhost", port: PORT });
    socket.setTimeout(1000);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    const no = () => {
      socket.destroy();
      resolve(false);
    };
    socket.once("error", no);
    socket.once("timeout", no);
  });
}

if (await alreadyServing()) {
  console.log(
    `개발 서버가 이미 http://localhost:${PORT} 에 떠 있어 그것을 같이 씁니다. ` +
      "그 서버를 켠 쪽을 끄면 이 창의 화면도 멈춥니다.",
  );
  process.exit(0);
}

const vite = fileURLToPath(new URL("../node_modules/vite/bin/vite.js", import.meta.url));
const child = spawn(process.execPath, [vite], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
