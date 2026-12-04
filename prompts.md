# Prompts

Every prompt written for this project, in order.

1. Read CLAUDE.md and start milestone 1.
2. proceed to milestone 2. if you reach it succesfully then proceed to each milestone in turn up to milestone 11. But only if tests pass along the way.
3. How do I run the application to see it for myself?
4. please create a README, and in this readme list each parameter and provide a description of what it means, as well as its default value.
5. I'd like it if every dancer is filled in a random color (from the full spectrum but not bright) -- and then when some dancers are highlighted, for example the leader and the final person or a recruited person, such things are shown by the color (and sometimes thickness) of their outline.
6. Can you add github actions to build/deploy the app such that it can be hosted by github pages. (I think this is a fine example to base it upon, as it has worked for me in the past: C:\Users\leonb\Dropbox\secretGeek\all_someday_projects\git_playground\wolf-sheep\.github\workflows\deploy-pages.yml)
7. I'd like to be able to click on an idle dancer and turn them into a new conga leader
8. Merging needs some work and may have some bugs or limitations. Sometimes a conga leader decides to merge with another conga line, but then seems to move in the wrong direction.
9. People who have resisted being recruited may move away from the conga line a little bit, to give it some room to keep moving
10. you're going too long on this task. You've misunderstood it. All a dancer need do is step out of the way if they are not succesfully recruited. I'm not trying to increase recruitment success. I'm just keen to see what it looks like (for myself). I expected it will make the movement more natural.
11. I see that (non conga) dancers have a jiggle home which does not move. The jiggle home *should* move -- a lot more slowly than the dancer themselves moves. o they might be jiggling quite quickly, but their jiggle home can be slowly moving, on essentially a random walk, so over time they will drift around to here or there, and not be fixed to the spot.
12. When the page is first loaded, and the dance floor has been drawn, and we are paused, then the dancefloor will be overlaid by a big heading in bright friendly dancing letters (with daring text shadows) should ask "Are you ready to conga?" and a subheading can inform us, "click any dancer to start a conga line" -- and a big play button under that... when they press that play button (or when they press the existing play button) then the overlaid headings and extra "play" button will be hidden.  (The overlay titles and the extra play button do not return when the game is paused... they are only shown when the game is first loaded)
13. THere should be two new lines in "are you ready to conga", like this: "are you\nready to\nconga?" and the word conga is larger than the other words. The line height would be fairly tight, like about 0.8
14. don't have any of the "Debug" flags default to true.
15. The .note that says  "Click an idle dancer to make them start a conga" should read "click any dancer to start a conga line"
16. Why do some conga line members leave the line? (Apart from the one at the end of the line, which I already understand)
17. fatigue Rate should be editable in the parameters list (if it isn't already)
18. the `<legend>Debug</legend>` should be called "Visualizers" instead, `<legend>Visualizers</legend>`
19. On mobile/narrow view ports, the `<aside>` containing the simulation settings should be shown below the dancefloor, instead of on the right.
20. the favicon should be the woman dancing emoji (maybe use svg to render it)
21. the color used for the "recruitment" circles is a variation of red... it should be a variation of green
22. When the page first loads, if the view port is mobile sized, then the dancefloor shouldn't default to 14 metres x 10 metres, but instead to 9 metres x 16 metres.
23. add a navigation bar with the title "conga line simulator" and a hamburger menu icon. By default the <aside> is hidden, and this hamburger menu icon is how it is shown or hidden.
24. Replace `<p class="note">Click any dancer to start a conga line</p>` with something like `<h2>Statistics</h2>`
25. when in mobile mode, the canvas should be scaled to fit the full width of the view port (even if it overflows vertically)
26. the way the dancefloor is rendered within the canvas has a *lot* of padding space. I want there to be no padding there at all.
27. instead of 9m x 16m the mobile dancefloor should be 9m x 12m
28. The fun title "are you|ready to|conga?" is too small. It should dominate the screen. Probably has to be more than twice the current size
29. the subtitle, "Click any dancer.." needs to be pushed lower down by a line or two, maybe it needs a margin-top 2em, whatever you think is the best way
30. add another debug visualizer option: line count. When enabled, each conga leader will have a floating number, centred right on top of them, that shows how many people are in their conga line. i.e. if they are the only person in their line and have not recruited anyone it will say "1". Once they have someone attached behind them it will be 2 and so on.
31. Looks good. By default the "line count" visualizer should be true.
32. Do some thinking about this before you implement it. I want to add another option, self-merge. WHen enabled, the leader can try to merge with its own line. It would only happen when the line is over a certain length (say 20) and when the leader "sees" the tail.
33. I want to reorganise the items in the `aside`. First should be the buttons. then the statistics. then the visualizers. then the parameters. then the "run" section which should be renamed "room", then "tables", then "files & sharing"
34. the minimum line length before self merge is possible should be a visible parameter
35. Think about this and ask any questions before implementing. When a "tail" is part of a self-merged conga-circle, it will continue to act as a target for existing conga lines to merge onto. In those cases the leader/tail will make room for the merging line, and the leader will merge onto the back of the joining line.
36. When a self-merge conga line forms then a big friendly, somewhat scary label will appear (and disappear) which says "conga|death-mill|activated" (across three lines like that) -- it will be very dramatic/extra. The color/outline of all members in a self-merge conga line (aka a "death-mill conga") will be red. And no one in a death mill conga is able to leave. (They can still let people join. They just can't leave)
37. Problem: I ran a simulation which ended up creating a 97 person conga death-mill, all stuck in the corner. Theres needs to be some kind of force that makes them want to be out of the corner a bit. There was some code to bias them toward forming a circle, i think it may not be taking into account that it wants that circle to be inside the room, not up against the wall.
38. Can you get every single prompt I have written for this project so far, and list them in a bullet point list, in a file called `prompts.md`
39. I've just updated claude.md with a new instruction at the start of the file. please follow it, starting now.
