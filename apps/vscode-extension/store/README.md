# ProCodrr for VS Code

Do your ProCodrr labs, quizzes and notes in the editor you already code in. Your labs are on the left, the lab you are doing is on the right, and your code is in the middle. Press **Run** and your code is checked. A check that fails shows what was expected and what your code gave.

![A lab in VS Code, with the code in the middle and the task and checks on the right.](https://raw.githubusercontent.com/veolms/veolms/main/apps/vscode-extension/store/lab.png)

## Your first lab

1. Open ProCodrr from the bar on the left and press **Sign in to ProCodrr**. Use the same account as on [procodrr.com](https://procodrr.com).
2. Pick a lab under **My labs**. They are listed by course and lecture. The first time, the extension makes a folder for your labs.
3. The task opens on the right. Write your code and press **Run**, or **Ctrl+Enter** (**Cmd+Enter** on a Mac).

You can start without [Node.js](https://nodejs.org): your code then runs with the copy inside VS Code. Install it when you want to use the `node` and `npm` commands yourself. **Get started** shows you where to get it.

## What you can do

**Labs.** Everything for one lab is on the right:

- **Task** says what to write.
- **Help** has the hints. More open as you try, and in many labs the answer opens after a few tries or once you pass. You can also read clues from your class, share one, or ask a question.
- **My tries** keeps every try, so you can go back to older code.
- **Try it**, in Node.js server labs, sends a request to your own server and shows the reply.

When you pass, ProCodrr runs your code once more and confirms it, and **Next** takes you to your next lab. Both side bars stay until you close them. A lab that runs only on the website says so in the list, and a click opens it there.

**Quizzes.** Open a lesson's quiz on the website and press the VS Code button beside it. Answer with the mouse or the number keys. If a question has JavaScript code in it, you can run that code first.

![A quiz question under the editor](https://raw.githubusercontent.com/veolms/veolms/main/apps/vscode-extension/store/quiz.png)

**Notes.** Open a lesson's notes on the website and press the VS Code button beside them, or choose **Read lesson notes** in the **…** menu of **My labs**. Read them beside your code, and open any example as a file you can change. JavaScript and TypeScript ones run with one press.

**Without the internet.** Choose **Download for offline** in the **…** menu of **My labs** to save a section's labs and notes, then keep working. Your saved notes open from the same menu. Your code and results go up when you are back online.

**Your daily goal.** The time you spend coding in labs counts toward it, the same as on the website.

## What is sent to ProCodrr

- The code in your lab folders, your results, your Node.js version and your quiz answers
- The time you spend coding in a lab
- A clue, question or reply for the class, only after you wrote it and pressed the button that sends it

Your code runs on your own computer. The extension does not read or send your other files, and it does not track how you use VS Code. Your sign-in is kept in VS Code's own safe storage. You can read the [privacy policy](https://procodrr.com/privacy).

## What you need

- A ProCodrr account with a course that has labs, quizzes or notes
- VS Code 1.106 or newer
- Node.js is good to have. Without it, keep VS Code up to date: TypeScript labs need a recent one

VS Code counts as one of the devices you can be signed in on. If something does not work, write to us from [Support](https://procodrr.com/support).

The [source code](https://github.com/veolms/veolms) is open, under the AGPL-3.0 licence.
