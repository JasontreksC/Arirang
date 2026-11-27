-- 기본 장르 시드. 다시 실행해도 중복되지 않는다(UNIQUE slug)
USE arirang;

INSERT INTO genres (name, slug) VALUES
  ('K-Pop',     'k-pop'),
  ('발라드',     'ballad'),
  ('댄스',       'dance'),
  ('힙합',       'hip-hop'),
  ('R&B',       'r-and-b'),
  ('인디',       'indie'),
  ('록',         'rock'),
  ('일렉트로닉', 'electronic'),
  ('포크',       'folk'),
  ('재즈',       'jazz'),
  ('트로트',     'trot'),
  ('OST',       'ost')
AS new
ON DUPLICATE KEY UPDATE name = new.name;
