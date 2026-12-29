/** Keep in sync with server/src/project-manager.js ASPECT_PRESETS. */
export const ASPECT_PRESETS = {
  '9:16': { width: 480, height: 854, label: '9:16 竖屏' },
  '16:9': { width: 1280, height: 720, label: '16:9 横屏' },
  '1:1': { width: 720, height: 720, label: '1:1 方形' },
  '4:3': { width: 960, height: 720, label: '4:3 标准' },
  '3:4': { width: 720, height: 960, label: '3:4 竖版' },
};

export const SHOT_MODES = [
  { value: 'r2v', label: '参考生视频 (R2V)' },
  { value: 'fl2v', label: '首尾帧 (FL2V)' },
  { value: 'i2v', label: '图生视频 (I2V)' },
  { value: 't2v', label: '文生视频 (T2V)' },
  { value: 'ref2v', label: '多参考 (Ref2V)' },
];

export const KIND_OPTIONS = [
  { value: 'short_drama', label: '短剧' },
  { value: 'cast_swap', label: '换脸' },
  { value: 'motion_transfer', label: '动作迁移' },
  { value: 'watermark', label: '去水印' },
  { value: 'music', label: '音乐' },
  { value: 'music_cover', label: '翻唱' },
];

export const TOPIC_OPTIONS = {
  genres: ['甜宠', '虐恋', '复仇', '悬疑', '奇幻', '穿越', '重生', '都市', '古装', '家庭', '儿童动画', '科幻', '喜剧', '励志', '剧情'],
  audienceGenders: ['女性向', '男性向', '全年龄', '青壮年'],
  audienceAges: ['婴幼儿', '学龄前', '小朋友', '青少年', '青年', '青壮年', '中年', '老年'],
  styles: ['吉卜力', '暖色绘本感', '水墨夜色', '国风工笔', '赛博霓虹', '胶片写实', '日系清新', '厚涂电影感', 'Q版卡通'],
  tones: ['温暖治愈', '轻松搞笑', '紧张悬疑', '催泪虐心', '热血燃向', '冷峻克制', '奇幻瑰丽'],
  endings: ['HE', 'BE', 'OE', '开放+番外'],
  epPresets: [1, 3, 5, 8, 10, 12, 20, 30],
  durationPresets: [1, 2, 3, 5, 10],
};
