# How fast it is

This page shows how long CostWire takes with little and with a lot of data, so you can tell whether it is fast enough for you. All charges here are made up.

In short: with 100,000 records, a page is ready in about 0.1 seconds after a click. A record is what one key spent on one model or item on one day.

- [In the browser](#in-the-browser)
- [The server](#the-server)
- [Reading from providers](#reading-from-providers)
- [Measure your own computer](#measure-your-own-computer)
- [How this was measured](#how-this-was-measured)

## In the browser

From the click until the finished page is drawn:

| | 10,000 records, 1 account | 100,000 records | 1,000,000 records |
| --- | ---: | ---: | ---: |
| Open the dashboard for the first time | 196 ms | 212 ms | 214 ms |
| Open it again | 87 ms | 104 ms | 108 ms |
| Choose another month | 20 ms | 79 ms | 76 ms |
| Choose the last 12 months | 25 ms | 103 ms | 132 ms |
| Open a project | 32 ms | 69 ms | 102 ms |

The first visit loads about 250 KB, fonts included. After that the browser only asks for numbers: 26 to 46 KB for the overview.

## The server

This is the part of CostWire that runs in the background and answers the browser.

| | 10,000 records | 10,000 records | 100,000 records | 1,000,000 records |
| --- | ---: | ---: | ---: | ---: |
| Accounts, projects, days | 1, 5, 667 | 10, 20, 334 | 50, 100, 667 | 50, 100, 1,112 |
| Check and save all records | 163 ms | 162 ms | 2,563 ms | 23,406 ms |
| Size of the data | 1.9 MB | 2.1 MB | 19.6 MB | 177.5 MB |
| Start | 144 ms | 150 ms | 156 ms | 170 ms |
| Overview | 17 / 1.5 ms | 37 / 3.9 ms | 90 / 11 ms | 159 / 14 ms |
| Projects | 2.6 / 0.9 ms | 4.3 / 1.9 ms | 9.7 / 7.4 ms | 13 / 8.7 ms |
| This month by project | 1.2 / 0.7 ms | 2.0 / 1.6 ms | 5.7 / 3.9 ms | 6.7 / 5.8 ms |
| 12 months by project | 15 / 2.9 ms | 37 / 7.2 ms | 261 / 26 ms | 741 / 48 ms |
| Single charges of 12 months, one page | 2.6 / 1.3 ms | 4.6 / 1.9 ms | 6.7 / 4.4 ms | 12 / 11 ms |
| Summary report of 12 months | 12 / 4.5 ms | 29 / 17 ms | 96 / 79 ms | 223 / 229 ms |
| Memory after these questions | 90 MB | 110 MB | 194 MB | 317 MB |
| Every charge of 12 months as CSV | 47 ms, 0.6 MB | 115 ms, 1.2 MB | 578 ms, 6.6 MB | 2,709 ms, 39.9 MB |
| Backup | 37 ms | 47 ms | 272 ms | 3,308 ms |

How to read this table:

- **Two times**, such as 17 / 1.5 ms: the first answer after a start, then the same question again.
- **Check and save all records** happens once, when years of history arrive. After that, a sync only touches the last few days.
- **Nothing to do:** CostWire uses no measurable processor time. Once a week it makes a copy of the data, which takes about as long as the backup in the table.

## Reading from providers

CostWire reads all providers at the same time, and up to three accounts of each.

- If every provider needs 300 ms to answer, 50 accounts of 10 providers are read in about 0.8 seconds.
- A provider that does not answer only holds up its own accounts. With 5 of the 50 hanging, the other 45 were read within 0.7 seconds.

## Measure your own computer

You need the [source code](../CONTRIBUTING.md#set-it-up). In its folder, run one of these:

```sh
node scripts/bench.mjs small ten fifty
node scripts/bench.mjs million
```

The first takes about half a minute, the second about one and a half. Each prints its columns of the server table. Nothing is sent anywhere, and the temporary folder is deleted afterwards. The browser and the providers were measured with tools that are not part of CostWire.

## How this was measured

| | |
|---|---|
| When | December 23, 2026, with CostWire 0.1.105 and Node.js 24.16.0 |
| Computer | A desktop with an AMD Ryzen 7 7800X3D and Windows 11, while other programs were running |
| Browser | Chrome 156 without a window, 1440 pixels wide, with animations turned off |
| Server table | The best of three starts |
| Browser table | The middle of three to five visits |

A slower computer takes longer. Nobody has measured CostWire on macOS, on Linux or on a small home server yet.
