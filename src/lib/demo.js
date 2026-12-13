// Demo dataset (local mode only): plausible figures so every page can be explored before real data is imported.
import { createRecord, mAdd, mNow } from '@/domain/fields.js'

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) }

export function demoRecords({ entities, members, networks }, months = 6) {
  const r = rng(42)
  const end = mAdd(mNow(), -1)
  const ms = Array.from({ length: months }, (_, i) => mAdd(end, i - months + 1))
  const ents = entities.slice(0, 6)
  const cms = members.slice(0, 3).map((m) => m.name)
  const out = []
  ents.forEach((entity, ei) => {
    networks.forEach((network, ni) => {
      let followers = Math.round(800 + r() * 9000 * (1 + ei * 0.3) * (network === 'LinkedIn' ? 1.4 : 1))
      const member = cms[(ei + ni) % cms.length] ?? ''
      ms.forEach((month, mi) => {
        const start = followers
        const gained = Math.round(start * (0.01 + r() * 0.05)), lost = Math.round(gained * (0.1 + r() * 0.3))
        followers = start + gained - lost
        const posts = Math.round(6 + r() * 14)
        const reach = Math.round(followers * (1.2 + r() * 3) * (1 + mi * 0.04))
        const impressions = Math.round(reach * (1.4 + r()))
        const likes = Math.round(reach * (0.015 + r() * 0.04)), comments = Math.round(likes * (0.05 + r() * 0.12)), shares = Math.round(likes * (0.03 + r() * 0.1)), clicks = Math.round(reach * (0.004 + r() * 0.02))
        out.push(createRecord({
          type: 'social', month, entity, network, member,
          f: {
            followersStart: start, followersEnd: followers, newFollowers: gained, newOrganic: Math.round(gained * 0.8), lost,
            reach, impressions, pageVisits: Math.round(reach * 0.03), uniqueVisitors: Math.round(reach * 0.022),
            likes, comments, shares, clicks, postsPlanned: posts + Math.round(r() * 3), postsPublished: posts,
            videoViews: network === 'TikTok' || network === 'Instagram' ? Math.round(reach * (0.3 + r() * 0.6)) : null,
            messagesReceived: Math.round(5 + r() * 30), messagesAnswered: Math.round(4 + r() * 26), responseTime: Math.round((1 + r() * 10) * 10) / 10,
          },
        }))
      })
    })
  })
  const designers = members.slice(0, 3).map((m) => m.name)
  ents.forEach((entity, ei) => ms.forEach((month) => {
    const member = designers[ei % designers.length] ?? ''
    const tPosts = Math.round(8 + r() * 20), tVideos = Math.round(r() * 5), tPrint = Math.round(r() * 4)
    const total = tPosts + tVideos + tPrint
    out.push(createRecord({
      type: 'design', month, entity, member,
      f: { tPosts, tVideos, tPrint, tBrand: Math.round(r() * 2), tPres: Math.round(r() * 2), tOther: 0, onBrief: Math.round(total * (0.8 + r() * 0.2)), noRetouch: Math.round(total * (0.55 + r() * 0.4)), onTime: Math.round(total * (0.7 + r() * 0.3)), retouches: Math.round(total * r() * 0.6), hours: Math.round(total * (1.2 + r() * 1.5)) },
    }))
  }))
  return out
}
