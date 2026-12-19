// Firebase 설정
// ------------------------------------------------------------
// 비어 있으면 "이 기기에만 저장" 모드로 동작합니다.
// Firebase 콘솔 → 프로젝트 설정 → 내 앱(웹)에서 나오는 값을 그대로 붙여 넣으면
// 로그인 + 기기 간 동기화가 켜집니다. (자세한 방법은 README.md 참고)
//
// 이 값들은 비밀번호가 아니라 "어느 Firebase 프로젝트인지"를 알려주는 주소 같은 것이라
// 공개 저장소(GitHub)에 올라가도 괜찮습니다. 데이터 보호는 Firestore 보안 규칙이 담당합니다.

export const firebaseConfig = {
  apiKey: "AIzaSyDgTUZs0Afuegx29RJIDCO0VlbaNqpA7Ng",
  authDomain: "gksldks-planner.firebaseapp.com",
  projectId: "gksldks-planner",
  storageBucket: "gksldks-planner.firebasestorage.app",
  messagingSenderId: "39027288267",
  appId: "1:39027288267:web:d17db7ac5bba8d50cf134e"
};
