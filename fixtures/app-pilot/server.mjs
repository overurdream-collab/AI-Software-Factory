// Auto-generated in pilot run 47031239011; reviewed starting point for the hardening replay.

import { createServer } from "node:http";

const tasks = [];
let taskIdCounter = 0;

const server = createServer((req, res) => {
  if (req.url === "/health") {
    res.statusCode = 200;
    res.end();
  } else if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end(
      `<!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Task Manager</title>
      </head>
      <body>
        <input id="taskInput" type="text" placeholder="Add a task">
        <button onclick="addTask()">Add</button>
        <ul id="taskList"></ul>
        <script>
          async function addTask() {
            const input = document.getElementById("taskInput");
            const title = input.value.trim();
            if (title) {
              const response = await fetch("/api/tasks", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json"
                },
                body: JSON.stringify({ title })
              });
              if (response.ok) {
                const task = await response.json();
                const taskList = document.getElementById("taskList");
                const li = document.createElement("li");
                li.textContent = task.title;
                taskList.appendChild(li);
              } else {
                alert("Failed to add task");
              }
            }
          }
        </script>
      </body>
      </html>`
    );
  } else if (req.url === "/api/tasks") {
    if (req.method === "GET") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(tasks));
    } else if (req.method === "POST") {
      let body = "";
      req.on("data", chunk => {
        body += chunk.toString();
      });
      req.on("end", () => {
        try {
          const { title } = JSON.parse(body);
          if (!title || title.trim() === "") {
            res.statusCode = 400;
            res.end();
          } else {
            const id = taskIdCounter++;
            tasks.push({ id, title });
            res.statusCode = 201;
            res.end(JSON.stringify({ id, title }));
          }
        } catch (e) {
          res.statusCode = 400;
          res.end();
        }
      });
    } else {
      res.statusCode = 404;
      res.end();
    }
  } else {
    res.statusCode = 404;
    res.end();
  }
});

server.listen(Number(process.env.PORT || 3000), "127.0.0.1", () => {
  console.log("Server is running on http://127.0.0.1:3000");
});
