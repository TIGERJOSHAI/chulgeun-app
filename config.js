// 서버 주소와 공개 키. 공개 키는 브라우저에 노출되어도 되는 값이며,
// 데이터 접근은 서버 쪽 규칙(supabase/schema.sql)이 막습니다.
window.APP_CONFIG = {
  url: "https://wrpxicaypggrjzjmfvlm.supabase.co",
  key: "sb_publishable_gZCxIgSSWqFjvdwra5m8WA_GXBOvGnD",
  // 아이디 뒤에 붙는 내부용 주소(아이디@이 값으로 저장됩니다). 메일은 보내지 않습니다.
  // 한 번 정하면 바꾸지 마세요. 바꾸면 기존 아이디로 로그인할 수 없습니다.
  idDomain: "wrpxicaypggrjzjmfvlm.supabase.co"
};
