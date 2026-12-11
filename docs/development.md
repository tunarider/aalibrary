# 개발

## 앱 실행

```
cd app && AALIB_CLIENT_ID=<클라이언트 id> npm run tauri dev
```

## AALIB_CLIENT_ID

GitHub 로그인에 쓰는 OAuth App의 클라이언트 id입니다. 실행할 때가 아니라 **빌드할 때** 읽어 앱에 넣습니다. 값을 바꾸면 다시 빌드됩니다. 이 저장소에는 실제 id를 적지 않습니다.

## AALIB_PROFILE

개발 빌드(`tauri dev`)에서만 듣습니다. 배포 빌드는 무시합니다. 계정이 다른 앱 두 개를 나란히 띄워 볼 때 씁니다.

```
AALIB_CLIENT_ID=<클라이언트 id> AALIB_PROFILE=b npm run tauri dev
```

`AALIB_PROFILE=b`이면 앱 식별자가 `net.tunaground.aalibrary-b`가 되어 자료 폴더가 따로 생기고, 평소 앱과 동시에 켤 수 있습니다. 키체인에는 계정 이름 `github-b`로 따로 저장됩니다. 값은 영문 소문자와 숫자 1~16자이고, 맞지 않으면 앱을 띄우지 않고 이유를 알립니다. 값이 없으면 평소와 같습니다.

두 번째로 띄운 앱은 화면 개발 서버(Vite)를 새로 켜지 않고 먼저 뜬 것을 같이 씁니다(`app/scripts/dev-server.mjs`). 그래서 먼저 띄운 쪽을 끄면 나중에 띄운 창의 화면도 멈춥니다. 그때는 나중 것도 껐다가 다시 띄웁니다.
