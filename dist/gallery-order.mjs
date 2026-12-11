export const featuredId = "18867243407887744";
export const captions = new Map([
  ["19934597247816768", "蓝夜高台"],
  ["20003278190237248", "雪樱"],
  ["19060374562820992", "雨夜街角"],
  ["17900783298792832", "红光回望"],
  [featuredId, "蓝色星环"],
  ["19994560834917952", "海与云"],
  ["17893383104286080", "墨色剑影"],
  ["19802334435169152", "红蓝眼眸"],
]);

const positions = new Map(Array.from(captions.keys(), (id, index) => [id, index]));
const byNumber = new Intl.Collator("zh-CN", { numeric: true });
export const compareIdDescending = (a, b) => byNumber.compare(b, a);

export function compareFeatured(a, b) {
  return (positions.get(a) ?? captions.size) - (positions.get(b) ?? captions.size)
    || compareIdDescending(a, b);
}

