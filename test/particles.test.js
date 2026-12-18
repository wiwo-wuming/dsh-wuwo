import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { clientComponents } from './helpers.js'

const { createParticleField, particleProgress, sampleParticle } = clientComponents(React, {})
const close = (a, b, epsilon = 1e-7) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`)

test('particle generation is repeatable, seedable and evenly stratified', () => {
  const dots = createParticleField(232)
  assert.deepEqual(dots, createParticleField(232))
  assert.notDeepEqual(dots, createParticleField(232, 123))
  dots.forEach((dot, i) => {
    assert.ok(dot.start >= i / dots.length && dot.start < (i + 1) / dots.length)
    assert.ok(dot.speed > 0 && dot.radius > 0 && dot.radius < 2)
    assert.equal(dot.heights.length, 6)
    assert.ok(dot.heights.every(y => y > 0 && y < 1))
  })
})

test('particle density follows width with a bounded allocation', () => {
  assert.equal(createParticleField(1).length, 72)
  assert.ok(createParticleField(320).length > createParticleField(160).length)
  assert.equal(createParticleField(100000).length, 192)
  for (const width of [0, -1, NaN, Infinity]) assert.deepEqual(createParticleField(width), [])
})

test('flow and infinity paths stay finite, bounded and deterministic', () => {
  for (const width of [1, 90, 232, 1000]) {
    for (const dot of createParticleField(width)) {
      for (const seconds of [-.2, 0, .016, 12, 3600, 1e7]) {
        for (const charge of [0, .25, .75, 1]) {
          const point = sampleParticle(dot, seconds, width, 24, charge)
          assert.ok(Object.values(point).every(Number.isFinite))
          assert.ok(point.x >= -8 && point.x <= width + 8)
          assert.ok(point.y >= 0 && point.y <= 24)
          assert.ok(point.opacity >= 0 && point.opacity <= 1)
          assert.deepEqual(point, sampleParticle(dot, seconds, width, 24, charge))
        }
      }
    }
  }
})

test('sampling does not mutate particle definitions or accumulate frame errors', () => {
  const dots = createParticleField(232), before = structuredClone(dots)
  for (let i = 0; i < 100; i++) dots.forEach(dot => sampleParticle(dot, i / 60, 232, 24, .5))
  assert.deepEqual(dots, before)
})

test('drift height and velocity are continuous at every waypoint', () => {
  for (const dot of createParticleField(232)) {
    for (let index = 0; index <= 6; index++) {
      const at = (index - dot.offset) * dot.segmentSeconds
      const before = sampleParticle(dot, at - .0001, 232, 24)
      const after = sampleParticle(dot, at + .0001, 232, 24)
      const centre = sampleParticle(dot, at, 232, 24)
      close(before.y, after.y, .00001)
      close(before.y, centre.y, .00001)
    }
  }
})

test('horizontal flow turns around outside the canvas while fully transparent', () => {
  const dot = { ...createParticleField(232)[0], direction: 1, surge: 0 }
  const at = (1 - dot.start) / dot.speed
  const before = sampleParticle(dot, at - .00001, 232, 24)
  const after = sampleParticle(dot, at + .00001, 232, 24)
  assert.equal(before.opacity, 0)
  assert.equal(after.opacity, 0)
})

test('infinity mode traces both lobes and crosses the same centre twice', () => {
  const dot = { ...createParticleField(232)[0], start: 0, direction: 1, surge: 0, flutter: 0 }
  const period = 1 / dot.speed
  const point = phase => sampleParticle(dot, period * phase, 232, 24, 1)
  for (const phase of [0, .5, 1]) { close(point(phase).x, 116); close(point(phase).y, 12) }
  assert.ok(point(.125).x > 116 && point(.125).y > 12)
  assert.ok(point(.375).x > 116 && point(.375).y < 12)
  assert.ok(point(.625).x < 116 && point(.625).y > 12)
  assert.ok(point(.875).x < 116 && point(.875).y < 12)
  close(point(.25).y, 12)
  close(point(.75).y, 12)
})

test('mode blending is continuous and clamps to the two endpoint paths', () => {
  const dot = createParticleField(232)[3]
  const at = charge => sampleParticle(dot, 2, 232, 24, charge)
  assert.deepEqual(at(-1), at(0))
  assert.deepEqual(at(2), at(1))
  for (const coordinate of ['x', 'y']) {
    close(at(.5)[coordinate], (at(0)[coordinate] + at(1)[coordinate]) / 2)
    close(at(1e-7)[coordinate], at(0)[coordinate])
    close(at(1 - 1e-7)[coordinate], at(1)[coordinate])
  }
})

test('both mode paths remain continuous across the horizontal turnaround', () => {
  for (const original of createParticleField(232)) {
    const dot = { ...original, direction: 1, surge: 0 }
    const at = (1 - dot.start) / dot.speed
    for (const charge of [0, .2, .5, .8, 1]) {
      const before = sampleParticle(dot, at - .00001, 232, 24, charge)
      const after = sampleParticle(dot, at + .00001, 232, 24, charge)
      const centre = sampleParticle(dot, at, 232, 24, charge)
      // Faster streaks travel farther over the sample interval. Check the
      // midpoint against the seam itself as well as a subpixel bound.
      for (const coordinate of ['x', 'y', 'opacity']) {
        close(before[coordinate], after[coordinate], .01)
        close((before[coordinate] + after[coordinate]) / 2, centre[coordinate], .000001)
      }
    }
  }
})

test('infinity has a dense field while normal drift keeps a sparse subset', () => {
  const dots = createParticleField(232)
  const baseline = dots.filter(dot => dot.base)
  assert.ok(dots.length >= 140)
  assert.ok(baseline.length >= 20 && baseline.length < 30)
  assert.ok(dots.length >= baseline.length * 5)
})

test('particle motion evolves in both directions without abrupt reversals', () => {
  const dots = createParticleField(232)
  assert.ok(dots.some(dot => dot.direction === -1))
  assert.ok(dots.some(dot => dot.direction === 1))
  for (const dot of dots) {
    assert.ok(dot.speed > dot.surge * dot.pulseRate)
    for (const at of [0, .1, 1, 4, 12]) {
      const movement = particleProgress(dot, at + .001) - particleProgress(dot, at)
      assert.ok(movement * dot.direction > 0)
      assert.ok(Math.abs(movement) < .001)
    }
  }
})

test('particle surges vary speed independently while preserving initial positions', () => {
  const dot = createParticleField(232)[3]
  close(particleProgress(dot, 0), dot.start)
  const speeds = [0, 1, 2, 3, 4].map(at => (particleProgress(dot, at + .001) - particleProgress(dot, at)) / .001)
  assert.ok(Math.max(...speeds) - Math.min(...speeds) > dot.speed * .1)
  const epsilon = .00001
  for (const at of [0, 1, 2]) {
    const left = (particleProgress(dot, at) - particleProgress(dot, at - epsilon)) / epsilon
    const right = (particleProgress(dot, at + epsilon) - particleProgress(dot, at)) / epsilon
    close(left, right, .000001)
  }
})

test('particle shimmer varies smoothly without disappearing or exceeding opacity limits', () => {
  const dot = { ...createParticleField(232)[2], start: .25, speed: 0, surge: 0 }
  const values = Array.from({ length: 40 }, (_, i) => sampleParticle(dot, i / 5, 232, 24, 1))
  assert.ok(Math.max(...values.map(p => p.opacity)) - Math.min(...values.map(p => p.opacity)) > .05)
  for (const point of values) {
    assert.ok(point.opacity > .1 && point.opacity <= 1)
    assert.ok(point.radius > 0 && point.radius < 2)
  }
  const before = sampleParticle(dot, 1, 232, 24, 1)
  const after = sampleParticle(dot, 1.0001, 232, 24, 1)
  close(before.opacity, after.opacity, .0001)
})

test('particle flutter stays inside a narrow band around the infinity curve', () => {
  let moved = false
  for (const dot of createParticleField(232)) {
    for (const at of [0, .5, 2, 5, 10]) {
      const actual = sampleParticle(dot, at, 232, 24, 1)
      const centre = sampleParticle({ ...dot, flutter: 0 }, at, 232, 24, 1)
      const distance = Math.hypot(actual.x - centre.x, actual.y - centre.y)
      assert.ok(distance <= .81)
      if (distance > .1) moved = true
    }
  }
  assert.equal(moved, true)
})

test('streak particles are a minority with faster paths and longer trails', () => {
  const dots = createParticleField(232)
  const streaks = dots.filter(dot => dot.streak)
  assert.ok(streaks.length > 0 && streaks.length < dots.length / 5)
  assert.ok(streaks.every(dot => dot.trailSteps === 5 && dot.opacity > .7))
  assert.ok(dots.filter(dot => !dot.streak).every(dot => dot.trailSteps === 2))
  const average = list => list.reduce((sum, dot) => sum + dot.speed, 0) / list.length
  assert.ok(average(streaks) > average(dots.filter(dot => !dot.streak)) * 1.3)
})
