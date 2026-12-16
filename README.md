# 🎄 연말 선물교환식 파티 웹앱 (Year-End Gift Exchange) 🎁

![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-4.7-010101?logo=socket.io&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-ffd166)
![Cloud Run Ready](https://img.shields.io/badge/Google%20Cloud%20Run-Ready-4285F4?logo=googlecloud&logoColor=white)

> **단톡방에 링크만 올리면 바로 시작하는 실시간 모바일 연말 선물교환식!**  
> 각자 성별·이름으로 캐릭터를 만들고 가져온 선물을 스마트폰으로 촬영하면, 다 함께 원형 테이블에 둘러앉아 **"저요저요!"** 로 무대에 올라 두근두근 랜덤 선물 뽑기를 즐기는 파티 웹앱입니다.

---

## ✨ 진행 흐름

1. **파티 입장**: 단톡방 링크 접속 → 성별(남/여) & 본인 이름으로 2D 연말 캐릭터 생성
2. **선물 촬영**: 스마트폰 카메라로 내가 가져온 선물 직접 촬영(또는 앨범 선택) — 뽑히기 전까지 타인에게 비공개 🤫
3. **원형 테이블 모임**: 전원 촬영 완료 시 원형 테이블 둘레에 캐릭터 착석
4. **"저요저요!" 무대 등장**: 뽑을 사람이 `저요저요!` 버튼을 누르면 캐릭터가 테이블 앞쪽 작은 무대로 통통 걸어가며 전원 화면이 뽑기 무대로 전환
5. **랜덤 선물 룰렛**: 무대 위 주인공이 `선물 뽑기!`를 누르면 본인 선물을 제외한 타인 선물 사진이 빠르게 스쳐지나가다 점점 느려지며 멈춤
6. **"감사합니다!!!" 세리머니**: 당첨된 선물 사진을 캐릭터가 양손으로 머리 위에 번쩍 들고 `"감사합니다!!!"` 축하 연출 + 컨페티 & 팡파레 🎉
7. **결과 앨범**: 모두 교환을 마치면 누가 누구의 선물을 받았는지 한눈에 모아보기

---

## 🌟 주요 특징

- **교란-안전(Derangement-Safe) 배정 알고리즘**: 본인이 가져온 선물을 뽑거나, 마지막 순서 사람이 자기 선물만 남는 데드락을 원천 차단합니다.
- **모바일 카메라 자동 최적화**: 고화질 스마트폰 사진도 클라이언트 Canvas에서 640px JPEG로 자동 리사이징·압축해 빠르게 업로드합니다.
- **별도 오디오 파일 없는 Web Audio 효과음**: 클릭, 룰렛 틱(점점 고조되는 음정), 팡파레를 브라우저에서 직접 합성합니다.
- **실시간 응원 이모지**: 대기 중인 친구들도 `👏 🎉 🔥 🎁 😂 ❤️` 이모지를 날리며 함께 즐길 수 있습니다.
- **DB 없이 즉시 실행**: 인메모리 + Socket.IO 단일 프로세스로 가볍게 동작합니다.

---

## 🚀 로컬 실행 방법

```bash
npm install
npm start
```

브라우저에서 `http://localhost:3001` 로 접속하세요.  
방 코드를 나누고 싶다면 `http://localhost:3001/?room=party2026` 처럼 URL 뒤에 `?room=방이름`을 붙여 공유할 수 있습니다.

---

## 🐳 Docker 실행

```bash
docker build -t year-end-gift-exchange .
docker run -p 8080:8080 year-end-gift-exchange
```

---

## ☁️ Google Cloud Run 1분 배포 (HTTPS 자동 지원)

스마트폰 브라우저 카메라 촬영(`capture="environment"`)은 **HTTPS** 환경에서 가장 매끄럽게 동작합니다. Cloud Run에 올리면 즉시 HTTPS 링크를 얻을 수 있습니다.

```bash
gcloud run deploy gift-exchange \
  --source . \
  --region asia-northeast3 \
  --allow-unauthenticated \
  --min-instances 1 \
  --max-instances 1 \
  --timeout 3600 \
  --session-affinity
```

모임이 끝난 뒤 불필요한 과금을 막으려면 최소 인스턴스를 0으로 내리거나 서비스를 삭제하세요:

```bash
# 최소 인스턴스 0으로 전환
gcloud run services update gift-exchange --region asia-northeast3 --min-instances 0

# 또는 서비스 완전 삭제
gcloud run services delete gift-exchange --region asia-northeast3
```

---

## 🏷️ 추천 GitHub Topics

`gift-exchange` · `secret-santa` · `party-game` · `socketio` · `nodejs` · `christmas` · `year-end`

---

마음에 드셨다면 오른쪽 위 **⭐ Star** 한 번 눌러주시면 큰 힘이 됩니다! 행복한 연말 보내세요 🎄🎁
