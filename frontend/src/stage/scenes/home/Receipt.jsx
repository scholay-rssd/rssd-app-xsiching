/** 仪式提交的回执。
 *
 * **与填写时同形**是关键：缘主刚在三个格子里报了数，回执就该还是那三个格子（已封定）；
 * 刚摇完六爻，回执就该是那六爻本身。换成一张「第一数 4 / 第二数 1」的清单，
 * 看着和刚才那一步不像一回事，缘主要重新对一遍才知道自己交的是什么。
 */
export function Receipt({ receipt }) {
  return (
    <div className="agh-receipt" aria-label={`我的提交：${receipt.title}`}>
      <small>{receipt.title}</small>

      {receipt.tiles?.length > 0 && (
        <div className="agh-receipt__tiles">
          {receipt.tiles.map((tile) => (
            <span key={tile.cap}>
              <b>{tile.v}</b>
              <em>{tile.cap}</em>
            </span>
          ))}
        </div>
      )}

      {receipt.yao?.length > 0 && (
        <div className="agh-receipt__yao" aria-label="摇定的六爻">
          {receipt.yao.map((line) => (
            <i
              key={line.position}
              className={[line.yang ? 'is-yang' : 'is-yin', line.moving ? 'is-moving' : ''].filter(Boolean).join(' ')}
            />
          ))}
        </div>
      )}

      {receipt.chips?.length > 0 && (
        <div className="agh-receipt__chips">
          {receipt.chips.map((chip) => <span key={chip}>{chip}</span>)}
        </div>
      )}

      {receipt.note && <p>{receipt.note}</p>}
    </div>
  )
}
